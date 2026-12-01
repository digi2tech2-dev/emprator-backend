'use strict';

require('dotenv').config();

const app = require('./app');
const config = require('./config/config');
const connectDB = require('./config/database');
const fulfillmentJob = require('./modules/orders/fulfillmentJob');
const syncProvidersJob = require('./modules/providers/syncProvidersJob');
const whatsappService = require('./modules/whatsapp/whatsapp.service');

const isExplicitlyDisabled = (value) => String(value || '').trim().toLowerCase() === 'false';


const startServer = async ({
    appInstance = app,
    connectDatabase = connectDB,
    fulfillment = fulfillmentJob,
    providerSync = syncProvidersJob,
    whatsapp = whatsappService,
    registerProcessHandlers = true,
    exitOnFailure = true,
} = {}) => {
    try {
        const jobs = config.backgroundJobsPolicy(process.env);
        if (jobs.errors.length) throw new Error(jobs.errors.join(' '));

        // 1. Connect to MongoDB first
        await connectDatabase();

        // 2. Then start listening
        const server = appInstance.listen(config.port, () => {
            console.log('');
            console.log('═══════════════════════════════════════════════════════');
            console.log(`  🚀  KA API`);
            console.log(`  🌍  Environment : ${config.env}`);
            console.log(`  📡  Port        : ${config.port}`);
            console.log(`  🔗  Base URL    : ${process.env.APP_URL || `http://localhost:${config.port}`}/api`);
            console.log('═══════════════════════════════════════════════════════');
            console.log('');
        });

        // Safe local inspection suppresses all jobs and WhatsApp initialization.
        // Otherwise use the validated background-job policy and WhatsApp flag.
        if (config.safeLocalProductionMode) {
            console.warn('[Startup] SAFE_LOCAL_PRODUCTION_MODE=true: jobs and WhatsApp initialization are disabled.');
        } else {
            if (jobs.enabled) {
                fulfillment.start();
                providerSync.start();
                console.log('[Startup] Order polling enabled (see FulfillmentJob schedule); catalog sync enabled.');
            } else {
                console.warn(`[Startup] Background jobs disabled; maintenance acknowledged=${jobs.maintenance}.`);
            }

            if (!isExplicitlyDisabled(process.env.WHATSAPP_AUTO_INIT)) {
                whatsapp.initializeWhatsAppClient().catch((err) => {
                    console.error('[WhatsApp] startup initialization failed:', err.message);
                });
            } else {
                console.log('[Startup] WhatsApp auto-init is disabled by WHATSAPP_AUTO_INIT=false.');
            }
        }

        if (typeof process.send === 'function') {
            process.send('ready');
        }

        // ── Graceful Shutdown ─────────────────────────────────────────────────────
        let shutdownInProgress = false;

        const gracefulShutdown = async (signal) => {
            if (shutdownInProgress) return;
            shutdownInProgress = true;

            console.log(`\n⚠️  Received ${signal}. Shutting down gracefully...`);

            // Arm the timeout before async cleanup so a stuck browser
            // cannot keep the process alive forever.
            const forceExitTimer = setTimeout(() => {
                console.error('❌ Graceful shutdown timed out. Forcing exit.');
                process.exit(1);
            }, 10_000);

            // Stop both cron jobs before closing HTTP
            fulfillment.stop();
            providerSync.stop();

            // Wait for Chromium to close before allowing this process to exit.
            try {
                await whatsapp.destroyWhatsAppClient();
            } catch (err) {
                console.warn('[WhatsApp] shutdown cleanup failed:', err.message);
            }

            server.close(async () => {
                console.log('✅ HTTP server closed.');
                const mongoose = require('mongoose');
                await mongoose.connection.close();
                console.log('✅ MongoDB connection closed.');
                clearTimeout(forceExitTimer);
                process.exit(signal === 'unhandledRejection' ? 1 : 0);
            });
        };

        if (registerProcessHandlers) {
            process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
            process.on('SIGINT', () => gracefulShutdown('SIGINT'));

            // ── Unhandled Rejections / Exceptions ─────────────────────────────────
            process.on('unhandledRejection', (reason) => {
                console.error('💥 Unhandled Promise Rejection:', reason);
                gracefulShutdown('unhandledRejection');
            });

            process.on('uncaughtException', (error) => {
                console.error('💥 Uncaught Exception:', error);
                process.exit(1);
            });
        }

        return server;
    } catch (error) {
        console.error('❌ Failed to start server:', error.message);
        if (exitOnFailure) process.exit(1);
        throw error;
    }
};

if (require.main === module) {
    startServer();
}

module.exports = { startServer };

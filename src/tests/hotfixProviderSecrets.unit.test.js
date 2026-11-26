'use strict';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'isolated-provider-test-secret';

const { Provider } = require('../modules/providers/provider.model');
const service = require('../modules/providers/provider.service');

const providerDoc = () => ({
    _id: '507f1f77bcf86cd799439011',
    name: 'Example supplier',
    baseUrl: 'https://supplier.example/api',
    apiToken: 'current-secret',
    apiKey: 'legacy-secret',
    toObject() {
        return {
            _id: this._id,
            name: this.name,
            baseUrl: this.baseUrl,
            apiToken: this.apiToken,
            apiKey: this.apiKey,
        };
    },
});

afterEach(() => jest.restoreAllMocks());

test('provider CRUD responses never return current or legacy credentials', async () => {
    const doc = providerDoc();
    jest.spyOn(Provider, 'findOne').mockResolvedValue(null);
    jest.spyOn(Provider, 'create').mockResolvedValue(doc);
    jest.spyOn(Provider, 'find').mockReturnValue({ sort: jest.fn().mockResolvedValue([doc]) });
    jest.spyOn(Provider, 'findById').mockResolvedValue(doc);
    jest.spyOn(Provider, 'findByIdAndUpdate').mockResolvedValue(doc);

    const results = [
        await service.createProvider({ name: doc.name, baseUrl: doc.baseUrl, apiToken: doc.apiToken }),
        ...(await service.listProviders()),
        await service.getProviderById(doc._id),
        await service.updateProvider(doc._id, { apiToken: 'replacement-secret' }),
    ];

    for (const result of results) {
        expect(result.hasApiToken).toBe(true);
        expect(result).not.toHaveProperty('apiToken');
        expect(result).not.toHaveProperty('apiKey');
        expect(JSON.stringify(result)).not.toMatch(/current-secret|legacy-secret|replacement-secret/);
    }
});

'use strict';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'isolated-universal-mfa-test-secret';
process.env.MONGO_URI = 'mongodb://127.0.0.1:1/never-connect-unit-tests';

const crypto = require('node:crypto');
const jwt = require('jsonwebtoken');
const { User } = require('../modules/users/user.model');
const config = require('../config/config');
const session = require('../shared/utils/sessionControl');

afterEach(() => jest.restoreAllMocks());

test('legacy accounts with MFA opt-in false can exchange a valid required OTP', async () => {
    const userId = '507f1f77bcf86cd799439011';
    const code = '123456';
    const otpHash = crypto.createHmac('sha256', config.jwt.secret).update(code).digest('hex');
    const user = { _id: userId, isTwoFactorEnabled: false, sessionVersion: '0', status: 'ACTIVE' };
    const challenge = jwt.sign({ id: userId, purpose: '2fa-pending', sv: '0' }, config.jwt.secret, { expiresIn: '5m' });
    const findOneAndUpdate = jest.spyOn(User, 'findOneAndUpdate')
        .mockImplementationOnce(() => ({ select: async () => ({ ...user, twoFactorOtp: otpHash }) }))
        .mockResolvedValueOnce({ ...user, twoFactorOtp: null });
    jest.spyOn(User, 'findById').mockResolvedValue(user);
    jest.spyOn(User, 'updateOne').mockResolvedValue({ acknowledged: true });

    await expect(session.exchange(challenge, code)).resolves.toMatchObject({ _id: userId });
    expect(findOneAndUpdate.mock.calls[0][0]).not.toHaveProperty('isTwoFactorEnabled');
});

test('universal MFA issues one-day access JWTs only after OTP verification', async () => {
    const userId = '507f1f77bcf86cd799439012';
    jest.spyOn(User, 'findById').mockResolvedValue({
        _id: userId,
        role: 'CUSTOMER',
        status: 'ACTIVE',
        isTwoFactorEnabled: false,
        sessionVersion: '0',
    });

    await expect(session.issue(userId)).rejects.toThrow(/Login verification required/);
    const token = await session.issue(userId, {}, true);
    const decoded = jwt.verify(token, config.jwt.secret);
    expect(decoded.mfa).toBe(true);
    expect(decoded.exp - decoded.iat).toBe(86400);
});

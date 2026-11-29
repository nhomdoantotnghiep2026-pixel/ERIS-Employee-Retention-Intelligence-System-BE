const jwt = require('jsonwebtoken');
const { AppError } = require('../errors/app-error');
const { env } = require('../../config/env');
const { TOKEN_PURPOSE } = require('../../modules/auth/helpers/auth.constants');

function createAuthenticate(findUser) {
return async function authenticate(request, _response, next) {
  const authorization = request.get('authorization');
  const [scheme, token] = authorization ? authorization.split(' ') : [];

  if (scheme !== 'Bearer' || !token) {
    return next(new AppError(401, 'A valid access token is required.'));
  }

  try {
    const payload = jwt.verify(token, env.auth.jwtSecret);

    if (payload.type !== TOKEN_PURPOSE.ACCESS || !payload.sub) {
      throw new AppError(401, 'A valid access token is required.');
    }

    const user = await findUser(Number(payload.sub));
    if (!user || user.status !== 'ACTIVE') throw new AppError(401, 'Account is inactive or no longer available.');
    request.auth = {
      userId: Number(payload.sub),
      roleId: payload.roleId,
      status: user.status
    };

    return next();
  } catch (error) {
    if (error instanceof AppError) return next(error);
    return next(new AppError(401, 'A valid access token is required.'));
  }
};
}
const {AuthRepository}=require('../../modules/auth/auth.repository');
const {databasePool}=require('../../config/database');
const repository=new AuthRepository(databasePool);
const authenticate=createAuthenticate(userId=>repository.findUserById(userId));
module.exports = { authenticate, createAuthenticate };

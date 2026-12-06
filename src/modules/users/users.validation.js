const { AppError } = require('../../common/errors/app-error');
const { UPDATABLE_HR_STATUS } = require('./helpers/users.constants');

function validateUserId(value) {
  const userId = Number(value);

  if (!Number.isSafeInteger(userId) || userId <= 0) {
    throw new AppError(400, 'User id must be a positive integer.');
  }

  return userId;
}

function validateUpdateUserStatusInput(body) {
  const status = typeof body?.status === 'string' ? body.status.trim().toUpperCase() : '';

  if (!Object.values(UPDATABLE_HR_STATUS).includes(status)) {
    throw new AppError(400, 'Status must be ACTIVE or INACTIVE.');
  }

  return { status };
}

function validateAccountId(value) {
  if (typeof value !== 'string' || !/^[1-9]\d{0,9}$/.test(value) || Number(value) > 2147483647) {
    throw new AppError(400, 'ID tài khoản phải là số nguyên dương, tối đa 2147483647.');
  }
  return Number(value);
}

function validateListUsersQuery(query) {
  const {page = '1', limit = '10', roleId, status, search = ''} = query;
  if ([page, limit, roleId].some(value => value !== undefined && (typeof value !== 'string' || !/^[1-9]\d{0,9}$/.test(value) || Number(value) > 2147483647)) ||
    Number(limit) > 1000 || typeof search !== 'string' || search.length > 254 ||
    (status !== undefined && !['ACTIVE', 'INACTIVE', 'IN_PROCESS'].includes(status))) {
    throw new AppError(400, 'Invalid account directory filters or pagination.');
  }
  return {page: Number(page), limit: Number(limit), roleId: roleId === undefined ? null : Number(roleId), status: status ?? null, search: search.trim()};
}

module.exports = { validateAccountId, validateUserId, validateUpdateUserStatusInput, validateListUsersQuery };

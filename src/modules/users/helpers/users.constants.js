const USER_ROLE = Object.freeze({
  ADMIN: 'ADMIN',
  HR: 'HR',
  EMPLOYEE: 'EMPLOYEE'
});

const UPDATABLE_HR_STATUS = Object.freeze({
  ACTIVE: 'ACTIVE',
  INACTIVE: 'INACTIVE'
});

module.exports = { USER_ROLE, UPDATABLE_HR_STATUS };

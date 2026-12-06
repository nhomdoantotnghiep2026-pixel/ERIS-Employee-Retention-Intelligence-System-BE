const { AppError } = require('../../common/errors/app-error');
const { JobHistoriesRepository } = require('../job-histories/job-histories.repository');
const { EmployeeBackgroundRepository } = require('../employees/repositories/employee-background.repository');
class AuthRepository {
  constructor(databasePool) {
    this.databasePool = databasePool;
  }

  async createHrAccount(actorId, input, passwordHash) {
    const client = await this.databasePool.connect();
    try {
      await client.query('BEGIN');
      const { rows: actors } = await client.query(
        `SELECT role.name AS role, users.status FROM users
         INNER JOIN role ON role.id = users.role_id WHERE users.id = $1 FOR SHARE OF users`, [actorId]);
      if (actors[0]?.role !== 'ADMIN' || actors[0]?.status !== 'ACTIVE') throw new AppError(403, 'Only an ACTIVE ADMIN can create HR accounts.');
      const { rows: roles } = await client.query("SELECT id FROM role WHERE name = 'HR'");
      if (roles.length !== 1) throw new AppError(503, 'HR role is not configured.');
      if (input.roleId !== undefined && input.roleId !== roles[0].id) throw new AppError(400, 'roleId must identify HR; ADMIN and EMPLOYEE accounts cannot be created here.');
      const { rows: profiles } = await client.query(
        `SELECT id, employee_code AS "employeeCode", hire_date::text AS "hireDate", employment_status
         FROM employees WHERE lower(btrim(email)) = lower($1) ORDER BY id FOR UPDATE`, [input.email]);
      await client.query('SELECT pg_advisory_xact_lock(hashtext(lower($1)))', [input.email]);
      let profile = profiles[0];
      const { rows: accounts } = await client.query(
        'SELECT id FROM users WHERE lower(btrim(email)) = lower($1) OR employee_id = $2', [input.email, profile?.id ?? null]);
      if (accounts.length) throw new AppError(409, 'An account already uses this profile or email.');
      if (profiles.length > 1 || (profile && profile.employment_status !== 'ACTIVE')) {
        throw new AppError(409, 'Email matches an ambiguous or inactive employee profile.');
      }
      if (!profile) {
        await client.query("SELECT pg_advisory_xact_lock(hashtextextended('employees.code-allocation', 0))");
        const { rows: concurrentProfiles } = await client.query(
          'SELECT id FROM employees WHERE lower(btrim(email)) = lower($1)', [input.email]);
        if (concurrentProfiles.length) throw new AppError(409, 'Employee profile was just created. Retry HR account creation.');
        while (!profile) {
          const { rows: [next] } = await client.query("SELECT nextval(pg_get_serial_sequence('employees', 'id')) AS id");
          const code = 'EMP' + String(next.id).padStart(3, '0');
          const { rows } = await client.query(
            `INSERT INTO employees (id, employee_code, full_name, email, hire_date, employment_status)
             SELECT $1, $2::text, $3, $4, $5::date, 'IN_PROCESS'
             WHERE NOT EXISTS (SELECT 1 FROM employees WHERE upper(employee_code) = $2::text OR id = $1)
             RETURNING id, employee_code AS "employeeCode", hire_date::text AS "hireDate"`,
            [next.id, code, input.fullName, input.email, input.hireDate]);
          profile = rows[0];
        }
      }
      const { rows } = await client.query(
        `INSERT INTO users (email, password, full_name, role_id, status, employee_id)
         VALUES ($1, $2, $3, $4, 'IN_PROCESS', $5)
         RETURNING id, email, full_name AS "fullName", role_id AS "roleId", status,
                   employee_id AS "employeeId", created_at AS "createdAt"`,
        [input.email, passwordHash, input.fullName, roles[0].id, profile.id]);
      await client.query('COMMIT');
      return { ...rows[0], role: 'HR', employeeCode: profile.employeeCode, hireDate: profile.hireDate };
    } catch (error) {
      await client.query('ROLLBACK');
      if (error.code === '23505') throw new AppError(409, 'Account or employee profile conflicts with an existing record.');
      throw error;
    } finally { client.release(); }
  }

  async findUserByEmail(email) {
    const { rows } = await this.databasePool.query(
      `SELECT
        users.id,
        users.email,
        users.password AS password,
        users.status,
        users.role_id AS "roleId",
        role.name AS "roleName",
        COALESCE(users.full_name, employees.full_name) AS "fullName"
      FROM users
      INNER JOIN role ON role.id = users.role_id
      LEFT JOIN employees ON employees.id = users.employee_id
      WHERE LOWER(users.email) = LOWER($1)
      LIMIT 1`,
      [email]
    );

    return rows[0] || null;
  }

  async findCurrentUserById(userId) {
    const { rows } = await this.databasePool.query(
      `SELECT
        users.id,
        users.email,
        users.status,
        role.name AS role,
        COALESCE(users.full_name, employees.full_name) AS "fullName"
      FROM users
      INNER JOIN role ON role.id = users.role_id
      LEFT JOIN employees ON employees.id = users.employee_id
      WHERE users.id = $1
      LIMIT 1`,
      [userId]
    );

    return rows[0] || null;
  }

  async findUserById(userId) {
    const { rows } = await this.databasePool.query(
      `SELECT id, email, status
       FROM users
       WHERE id = $1
       LIMIT 1`,
      [userId]
    );

    return rows[0] || null;
  }

  async findUserForTokenById(userId) {
    const { rows } = await this.databasePool.query(
      `SELECT
        users.id,
        users.email,
        users.status,
        users.role_id AS "roleId"
      FROM users
      WHERE users.id = $1
      LIMIT 1`,
      [userId]
    );

    return rows[0] || null;
  }

  async findUserCredentialsById(userId) {
    const { rows } = await this.databasePool.query(
      `SELECT id, password AS password, status
       FROM users
       WHERE id = $1
       LIMIT 1`,
      [userId]
    );

    return rows[0] || null;
  }

  async updatePassword(userId, passwordHash, status) {
    const client = await this.databasePool.connect();
    try {
      await client.query('BEGIN');
      const { rows: accounts } = await client.query(
        'SELECT id, status, employee_id AS "employeeId" FROM users WHERE id = $1 FOR UPDATE', [userId]);
      const account = accounts[0];
      if (!account) throw new AppError(404, 'Account not found.');
      const activating = account.status === 'IN_PROCESS' && status === 'ACTIVE';
      const { rows } = await client.query(
        `UPDATE users SET password = $2, status = $3 WHERE id = $1 RETURNING id`,
        [userId, passwordHash, status]);
      if (activating && account.employeeId != null) {
        const { rows: profiles } = await client.query(
          `SELECT id, employment_status AS status, department_id AS "departmentId",
                  position_id AS "positionId", to_char(hire_date, 'YYYY-MM-DD') AS "hireDate"
           FROM employees WHERE id = $1 FOR UPDATE`, [account.employeeId]);
        const profile = profiles[0];
        if (!profile || profile.status === 'INACTIVE') {
          throw new AppError(409, 'Employee profile cannot be activated.');
        }
        if (profile.status === 'IN_PROCESS') {
          await client.query(
            `UPDATE employees SET employment_status = 'ACTIVE', updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
            [profile.id]);
          const histories = new JobHistoriesRepository(client);
          if (profile.departmentId != null && profile.positionId != null && !await histories.latest(profile.id)) {
            await histories.insert(profile.id, {
              departmentId: profile.departmentId,
              positionId: profile.positionId,
              startDate: profile.hireDate,
              endDate: null
            }, 'HIRE');
          }
          await new EmployeeBackgroundRepository(client).activate(profile.id);
        }
      }
      await client.query('COMMIT');
      return rows[0];
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally { client.release(); }
  }
}

module.exports = { AuthRepository };

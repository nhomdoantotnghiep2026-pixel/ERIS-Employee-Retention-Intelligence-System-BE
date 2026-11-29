const { AppError } = require('../../common/errors/app-error');
const { auditMutation, transaction } = require('../audit_logs/repositories/audit.repository');
class DepartmentsRepository {
  constructor(databasePool) {
    this.databasePool = databasePool;
  }

  async findUserRoleById(userId) {
    const { rows } = await this.databasePool.query(
      `SELECT role.name AS role
       FROM users
       INNER JOIN role ON role.id = users.role_id
       WHERE users.id = $1
       LIMIT 1`,
      [userId]
    );

    return rows[0] || null;
  }

  async findAll() {
    const { rows } = await this.databasePool.query(
      `SELECT id, code, name, description, status,
       EXISTS (SELECT 1 FROM employees e LEFT JOIN positions p ON p.id=e.position_id
         WHERE e.employment_status='ACTIVE' AND (e.department_id=departments.id OR p.department_id=departments.id)) AS "hasActiveEmployees"
       FROM departments
       ORDER BY id ASC`
    );

    return rows;
  }

  async create(data, actorId) {
    return transaction(this.databasePool, client => auditMutation(client,
      { actorId, table: 'departments', id: null, action: 'CREATE' },
      () => new DepartmentsRepository(client)._create(data)));
  }
  async _create({ name, description }) {
    const { rows } = await this.databasePool.query(
      `WITH new_department_id AS (
         SELECT nextval(pg_get_serial_sequence('departments', 'id')) AS id
       )
       INSERT INTO departments (id, code, name, description)
       SELECT
         id,
         'DP' || LPAD(id::text, 3, '0'),
         $1,
         $2
       FROM new_department_id
       RETURNING
         id,
         code,
         name,
         description,
         status,
         created_at AS "createdAt",
         updated_at AS "updatedAt"`,
      [name, description]
    );

    return rows[0];
  }

  async findById(id) {
    const { rows } = await this.databasePool.query(
      `SELECT id, code, name, description, status,
       EXISTS (SELECT 1 FROM employees e LEFT JOIN positions p ON p.id=e.position_id
         WHERE e.employment_status='ACTIVE' AND (e.department_id=departments.id OR p.department_id=departments.id)) AS "hasActiveEmployees"
       FROM departments
       WHERE id = $1
       LIMIT 1`,
      [id]
    );

    return rows[0] || null;
  }

  async hasActiveEmployees(departmentId) {
    const { rows } = await this.databasePool.query(
      `SELECT EXISTS (
         SELECT 1
         FROM employees e LEFT JOIN positions p ON p.id=e.position_id
         WHERE (e.department_id = $1 OR p.department_id = $1)
           AND e.employment_status = 'ACTIVE'
       ) AS "hasActiveEmployees"`,
      [departmentId]
    );

    return rows[0].hasActiveEmployees;
  }

  async deactivate(id, actorId) {
    return transaction(this.databasePool, client => auditMutation(client,
      { actorId, table: 'departments', id: id, action: 'SOFT_DELETE' },
      () => new DepartmentsRepository(client)._deactivate(id)));
  }
  async assertEditable(id) {
    await this.databasePool.query('SELECT id FROM positions WHERE department_id=$1 ORDER BY id FOR UPDATE', [id]);
    await this.databasePool.query('SELECT e.id FROM employees e LEFT JOIN positions p ON p.id=e.position_id WHERE e.department_id=$1 OR p.department_id=$1 ORDER BY e.id FOR SHARE OF e', [id]);
    if (await this.hasActiveEmployees(id)) throw new AppError(409, 'Phòng ban còn nhân sự ACTIVE tham chiếu trực tiếp hoặc qua chức danh; không được sửa hoặc xóa. / Active employees still reference this department or its positions.');
  }
  async _deactivate(id) {
    await this.assertEditable(id);
    const { rows } = await this.databasePool.query(
      `UPDATE departments
       SET status = 'INACTIVE',
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $1
       RETURNING
         id,
         code,
         name,
         description,
         status,
         updated_at AS "updatedAt"`,
      [id]
    );

    return rows[0] || null;
  }

  async update(id, data, actorId) {
    return transaction(this.databasePool, client => auditMutation(client,
      { actorId, table: 'departments', id: id, action: 'UPDATE' },
      () => new DepartmentsRepository(client)._update(id, data)));
  }
  async _update(id, department) {
    await this.assertEditable(id);
    const assignments = [];
    const values = [];

    if (Object.hasOwn(department, 'name')) {
      values.push(department.name);
      assignments.push(`name = $${values.length}`);
    }

    if (Object.hasOwn(department, 'description')) {
      values.push(department.description);
      assignments.push(`description = $${values.length}`);
    }

    values.push(id);
    const { rows } = await this.databasePool.query(
      `UPDATE departments
       SET ${assignments.join(', ')},
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $${values.length}
       RETURNING
         id,
         code,
         name,
         description,
         status,
         updated_at AS "updatedAt"`,
      values
    );

    return rows[0] || null;
  }
}

module.exports = { DepartmentsRepository };

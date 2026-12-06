const {AppError}=require('../../common/errors/app-error');
const {transaction,writeAudit}=require('../audit_logs/repositories/audit.repository');
class UsersRepository {
  constructor(databasePool) {
    this.databasePool = databasePool;
  }

  async findReadActorById(userId) {
    const { rows } = await this.databasePool.query(
      "SELECT u.id, u.status, r.name AS role FROM users u JOIN role r ON r.id=u.role_id WHERE u.id=$1 LIMIT 1", [userId]);
    return rows[0] || null;
  }

  async listAccounts() {
    const { rows } = await this.databasePool.query(
      `SELECT to_jsonb(account) AS data FROM (
         SELECT u.id, u.email, u.full_name AS "fullName",
           jsonb_build_object('id', r.id, 'name', r.name) AS role,
           u.status, u.employee_id AS "employeeId", u.created_at AS "createdAt", u.updated_at AS "updatedAt"
         FROM users u LEFT JOIN role r ON r.id=u.role_id
       ) account ORDER BY account.id ASC`);
    return rows.map(row => row.data);
  }
  async listAccountPage({page, limit, search, roleId, status}) {
    const offset = (page - 1) * limit;
    const {rows: [result]} = await this.databasePool.query(`
      WITH matched AS (
        SELECT u.id FROM users u
        WHERE ($1::text = '' OR strpos(lower(concat(u.email, ' ', u.full_name)), lower($1::text)) > 0)
          AND ($2::integer IS NULL OR u.role_id = $2::integer)
          AND ($3::text IS NULL OR u.status::text = $3::text)
      ), account_page AS (
        SELECT u.id, u.email, u.full_name AS "fullName",
          jsonb_build_object('id', r.id, 'name', r.name) AS role,
          u.status, u.employee_id AS "employeeId", u.created_at AS "createdAt", u.updated_at AS "updatedAt"
        FROM (SELECT id FROM matched ORDER BY id LIMIT $4 OFFSET $5) m
        JOIN users u ON u.id=m.id LEFT JOIN role r ON r.id=u.role_id
      )
      SELECT COALESCE((SELECT jsonb_agg(account_page ORDER BY id) FROM account_page), '[]'::jsonb) AS data,
        (SELECT count(*)::int FROM matched) AS total,
        count(*) FILTER (WHERE r.name='HR')::int AS hr,
        count(*) FILTER (WHERE r.name='EMPLOYEE')::int AS employee
      FROM users u LEFT JOIN role r ON r.id=u.role_id`, [search, roleId, status, limit, offset]);
    return {data: result.data, pagination: {page, limit, total: result.total, hasMore: offset + limit < result.total},
      roleCounts: {hr: result.hr, employee: result.employee}};
  }
  async findAccountById(userId) {
    const { rows } = await this.databasePool.query(
      `SELECT to_jsonb(account) AS data FROM (
         SELECT u.id, u.email, u.full_name AS "fullName",
           jsonb_build_object('id', r.id, 'name', r.name) AS role,
           u.status, u.employee_id AS "employeeId", u.created_at AS "createdAt", u.updated_at AS "updatedAt"
         FROM users u LEFT JOIN role r ON r.id=u.role_id WHERE u.id=$1 LIMIT 1
       ) account`, [userId]);
    return rows[0]?.data || null;
  }
  async findUserRoleById(userId) {
    const { rows } = await this.databasePool.query(
      `SELECT users.id, role.name AS role
       FROM users
       INNER JOIN role ON role.id = users.role_id
       WHERE users.id = $1
       LIMIT 1`,
      [userId]
    );

    return rows[0] || null;
  }

  async findUserById(userId) {
    const { rows } = await this.databasePool.query(
      `SELECT users.id, role.name AS role
       FROM users
       INNER JOIN role ON role.id = users.role_id
       WHERE users.id = $1
       LIMIT 1`,
      [userId]
    );

    return rows[0] || null;
  }

  async updateHrStatus(userId, status, actorId) {
    return transaction(this.databasePool, async client => {
      const actor=(await client.query("SELECT u.id FROM users u JOIN role r ON r.id=u.role_id WHERE u.id=$1 AND u.status='ACTIVE' AND r.name='ADMIN' FOR SHARE OF u,r",[actorId])).rows[0];
      if(!actor)throw new AppError(403,'Chỉ Admin đang hoạt động được đổi trạng thái tài khoản.');
      const before=(await client.query(`SELECT u.id,u.email,u.full_name AS "fullName",u.status,u.employee_id AS "employeeId",r.name AS role,u.created_at AS "createdAt"
        FROM users u JOIN role r ON r.id=u.role_id WHERE u.id=$1 FOR UPDATE OF u`,[userId])).rows[0];
      if(!before)throw new AppError(404,'Không tìm thấy tài khoản.');
      if(!['HR','EMPLOYEE'].includes(before.role))throw new AppError(403,'Chỉ được khóa hoặc mở khóa tài khoản HR và nhân viên.');
      if(before.status==='IN_PROCESS')throw new AppError(409,'Tài khoản chưa hoàn tất kích hoạt. Không thể dùng thao tác mở khóa để bỏ qua xác minh.');
      if(status==='ACTIVE'&&before.role==='EMPLOYEE'&&before.employeeId!=null){
        const employee=(await client.query('SELECT employment_status FROM employees WHERE id=$1 FOR SHARE',[before.employeeId])).rows[0];
        if(!employee||employee.employment_status!=='ACTIVE')throw new AppError(409,'Hồ sơ nhân viên đang ngừng hoạt động, chưa thể mở khóa tài khoản.');
      }
      if(before.status===status)return before;
      const updated=(await client.query('UPDATE users SET status=$2,updated_at=CURRENT_TIMESTAMP WHERE id=$1 RETURNING id,status',[userId,status])).rows[0];
      await writeAudit(client,{actorId,entityType:'users',entityId:userId,action:'UPDATE',oldValue:{status:before.status},newValue:{status:updated.status}});
      return {...before,status:updated.status};
    });
  }
}
module.exports = { UsersRepository };

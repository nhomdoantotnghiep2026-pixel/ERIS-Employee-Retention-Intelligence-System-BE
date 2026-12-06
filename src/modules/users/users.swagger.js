const usersPaths = {
  '/api/users/{id}/status': {
    patch: {
      tags: ['Users'],
      summary: 'ADMIN khóa/mở khóa tài khoản HR và EMPLOYEE',
      security: [{ bearerAuth: [] }],
      parameters: [{
        name: 'id',
        in: 'path',
        required: true,
        schema: { type: 'integer', minimum: 1 }
      }],
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: {
              type: 'object',
              required: ['status'],
              properties: {
                status: { type: 'string', enum: ['ACTIVE', 'INACTIVE'] }
              }
            }
          }
        }
      },
      responses: {
        200: { description: 'Cập nhật trạng thái thành công.' },
        400: { description: 'ID hoặc status không hợp lệ.' },
        401: { description: 'Thiếu hoặc sai access token.' },
        403: { description: 'Không phải ADMIN ACTIVE hoặc tài khoản đích không phải HR/EMPLOYEE.' },
        404: { description: 'Không tìm thấy user.' }
      }
    }
  }
};

const accountSchema = {
  type: 'object', properties: {
    id: { type: 'integer' }, email: { type: 'string', format: 'email' }, fullName: { type: 'string', nullable: true },
    role: { type: 'object', properties: { id: { type: 'integer', nullable: true }, name: { type: 'string', nullable: true, example: 'HR' } } },
    status: { type: 'string', example: 'ACTIVE' }, employeeId: { type: 'integer', nullable: true },
    createdAt: { type: 'string', format: 'date-time' }, updatedAt: { type: 'string', format: 'date-time' }
  }
};
const readErrors = {
  401: { description: 'Thiếu, hết hạn hoặc sai access token.' },
  403: { description: 'Không đủ quyền hoặc tài khoản không ACTIVE. Quyền được kiểm tra lại trong database.' }
};
usersPaths['/api/users'] = { get: {
  tags: ['Users'], summary: 'Admin xem tất cả tài khoản', security: [{ bearerAuth: [] }],
  description: 'Chỉ ADMIN ACTIVE. Khi gửi tham số lọc hoặc phân trang, trả trang tài khoản theo ID tăng dần, pagination và tổng số tài khoản HR/EMPLOYEE trong roleCounts. Yêu cầu không có tham số trả danh sách đầy đủ theo hợp đồng cũ.',
  parameters: [
    {name: 'page', in: 'query', schema: {type: 'integer', minimum: 1, default: 1}},
    {name: 'limit', in: 'query', schema: {type: 'integer', minimum: 1, maximum: 1000, default: 10}},
    {name: 'roleId', in: 'query', schema: {type: 'integer', minimum: 1}},
    {name: 'status', in: 'query', schema: {type: 'string', enum: ['ACTIVE', 'INACTIVE', 'IN_PROCESS']}},
    {name: 'search', in: 'query', schema: {type: 'string', maxLength: 254}}
  ],
  responses: { ...readErrors,
    200: { description: 'data là mảng thông tin tài khoản.', content: { 'application/json': { schema: {
      type: 'object', properties: {
        data: {type: 'array', items: accountSchema},
        pagination: {type: 'object', properties: {page: {type: 'integer'}, limit: {type: 'integer'}, total: {type: 'integer'}, hasMore: {type: 'boolean'}}},
        roleCounts: {type: 'object', properties: {hr: {type: 'integer'}, employee: {type: 'integer'}}}
      }
    } } } } }
} };
usersPaths['/api/users/{id}'] = { get: {
  tags: ['Users'], summary: 'Xem chi tiết tài khoản: ADMIN xem tất cả, role khác chỉ xem bản thân', security: [{ bearerAuth: [] }],
  description: 'Tài khoản gọi phải ACTIVE. ADMIN xem bất kỳ user nào; HR và EMPLOYEE chỉ xem khi ID trên URL bằng ID user đang đăng nhập. Dùng ID tài khoản, không phải employeeId. role trả object {id,name} theo dữ liệu thật. Không cần employeeId để xem tài khoản bản thân.',
  parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer', minimum: 1, maximum: 2147483647 } }],
  responses: { ...readErrors,
    200: { description: 'data chứa thông tin tài khoản.', content: { 'application/json': { schema: { type: 'object', properties: { data: accountSchema } } } } },
    400: { description: 'ID tài khoản không hợp lệ.' }, 404: { description: 'Không tìm thấy tài khoản.' }
  }
} };
module.exports = { usersPaths };

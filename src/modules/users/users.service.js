const { AppError } = require('../../common/errors/app-error');
const { USER_ROLE, UPDATABLE_HR_STATUS } = require('./helpers/users.constants');

class UsersService {
  constructor({ usersRepository, revokeUserSessions = async () => undefined }) {
    this.usersRepository = usersRepository;
    this.revokeUserSessions = revokeUserSessions;
  }

  async readActor(actorId) {
    const actor = await this.usersRepository.findReadActorById(actorId);
    if (!actor || actor.status !== 'ACTIVE') throw new AppError(403, 'Tài khoản phải đang ACTIVE.');
    return actor;
  }

  async listUsers(actorId, query) {
    const actor = await this.readActor(actorId);
    if (actor.role !== USER_ROLE.ADMIN) throw new AppError(403, 'Chỉ ADMIN được xem danh sách tài khoản.');
    return query ? this.usersRepository.listAccountPage(query) : this.usersRepository.listAccounts();
  }

  async getUser({ actorId, userId }) {
    const actor = await this.readActor(actorId);
    if (actor.role !== USER_ROLE.ADMIN && Number(actor.id) !== Number(userId)) {
      throw new AppError(403, 'Bạn chỉ được xem tài khoản của chính mình.');
    }
    const user = await this.usersRepository.findAccountById(userId);
    if (!user) throw new AppError(404, 'Không tìm thấy tài khoản.');
    return user;
  }

  async updateHrStatus({ actorId, userId, status }) {
    const actor = await this.readActor(actorId);
    if (actor?.role !== USER_ROLE.ADMIN) {
      throw new AppError(403, 'Only ADMIN can update account status.');
    }

    const targetUser = await this.usersRepository.findUserById(userId);
    if (!targetUser) {
      throw new AppError(404, 'User not found.');
    }

    if (![USER_ROLE.HR, USER_ROLE.EMPLOYEE].includes(targetUser.role)) {
      throw new AppError(403, 'Only HR or EMPLOYEE account status can be updated.');
    }

    const updatedUser = await this.usersRepository.updateHrStatus(userId, status, actorId);

    if (!updatedUser) {
      throw new AppError(404, 'User not found.');
    }

    if (status === UPDATABLE_HR_STATUS.INACTIVE) {
      await this.revokeUserSessions(userId);
    }

    return {
      id: updatedUser.id,
      email: updatedUser.email,
      fullName: updatedUser.fullName,
      role: updatedUser.role,
      status: updatedUser.status,
      createdAt: updatedUser.createdAt
    };
  }
}

module.exports = { UsersService };

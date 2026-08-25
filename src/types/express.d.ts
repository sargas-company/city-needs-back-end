import { User as DbUser } from '../modules/users/users.entity';

declare module 'express-serve-static-core' {
  interface Request {
    dbUser: DbUser;
  }
}

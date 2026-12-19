import { updateAccount } from '@/lib/update-account';

export function PATCH(request: Request) {
  return updateAccount(request);
}

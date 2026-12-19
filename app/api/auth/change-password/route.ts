import { updateAccount } from '@/lib/update-account';

export function POST(request: Request) {
  return updateAccount(request, true);
}

import { withBasePath } from '@/src/config/paths';

export async function sessionFetch(url: string, init?: RequestInit) {
  const response = await fetch(url, init);
  if (response.status === 401 && typeof window !== 'undefined') {
    const token = localStorage.getItem('tripFareCalc_token');
    if (token && new Headers(init?.headers).get('authorization') === 'Bearer ' + token) {
      localStorage.removeItem('tripFareCalc_token');
      localStorage.removeItem('tripFareCalc_user');
      window.location.replace(withBasePath('/user?auth=login&expired=1'));
    }
  }
  return response;
}

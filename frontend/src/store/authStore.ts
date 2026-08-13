import { create } from 'zustand';
import axios from 'axios';
import { getApiBaseUrl } from '../utils/envEndpoints';
import { formatApiError } from '../utils/apiError';
import { orderLog } from '../utils/logger';

const API_URL = getApiBaseUrl();

export interface AuthState {
  accessToken: string | null;
  userId:      string | null;
  username:    string | null;
  loggingIn:   boolean;
  loginError:  string | null;
  ready:       boolean;

  init:    () => Promise<void>;
  login:   (username: string, password: string) => Promise<boolean>;
  logout:  () => Promise<void>;
  refresh: () => Promise<boolean>;
}

function decodePayload(token: string): { sub: string; username: string; exp: number } | null {
  try {
    const base64 = token.split('.')[1];
    return JSON.parse(atob(base64));
  } catch {
    return null;
  }
}

export const useAuthStore = create<AuthState>((set, get) => ({
  accessToken: null,
  userId:      null,
  username:    null,
  loggingIn:   false,
  loginError:  null,
  ready:       false,

  init: async () => {
    const ok = await get().refresh();
    if (ok) {
      orderLog.info('Session restored from refresh cookie');
    } else {
      orderLog.info('No valid session — showing login');
    }
    set({ ready: true });
  },

  login: async (username: string, password: string) => {
    set({ loggingIn: true, loginError: null });
    try {
      const res = await axios.post(
        `${API_URL}/auth/login`,
        { username, password },
        { withCredentials: true },
      );
      const { access_token, user_id, username: uname } = res.data;
      set({
        accessToken: access_token,
        userId:      user_id,
        username:    uname,
        loggingIn:   false,
      });
      orderLog.info(`Logged in as ${uname} (${user_id})`);
      return true;
    } catch (err) {
      const msg = formatApiError(err);
      set({ loggingIn: false, loginError: msg });
      orderLog.error(`Login failed: ${msg}`);
      return false;
    }
  },

  logout: async () => {
    try {
      await axios.post(`${API_URL}/auth/logout`, {}, { withCredentials: true });
    } catch {
      /* still clear client session if the request fails (offline, etc.) */
    }
    set({ accessToken: null, userId: null, username: null, loginError: null });
    orderLog.info('Logged out (refresh cookie cleared)');
  },

  refresh: async () => {
    try {
      const res = await axios.post(
        `${API_URL}/auth/refresh`,
        {},
        { withCredentials: true },
      );
      const { access_token } = res.data;
      const payload = decodePayload(access_token);
      if (payload) {
        set({
          accessToken: access_token,
          userId:      payload.sub,
          username:    payload.username,
        });
      }
      return true;
    } catch {
      set({ accessToken: null, userId: null, username: null });
      return false;
    }
  },
}));

// Axios interceptor: attach Authorization header to all requests
axios.interceptors.request.use((config) => {
  const token = useAuthStore.getState().accessToken;
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

// Axios interceptor: on 401, try refresh once
let isRefreshing = false;
axios.interceptors.response.use(
  (res) => res,
  async (err) => {
    const orig = err.config;
    if (
      err.response?.status === 401 &&
      !orig._retried &&
      !orig.url?.includes('/auth/')
    ) {
      orig._retried = true;
      if (!isRefreshing) {
        isRefreshing = true;
        const ok = await useAuthStore.getState().refresh();
        isRefreshing = false;
        if (ok) return axios(orig);
      }
      void useAuthStore.getState().logout();
    }
    return Promise.reject(err);
  },
);

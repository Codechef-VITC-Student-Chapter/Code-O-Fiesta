export const authService = {
  logout: async () => {
    // Releases this device so the account can sign in elsewhere.
    await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' }).catch(() => {});
    if (typeof window !== 'undefined') {
      window.sessionStorage.removeItem('cof_session');
    }
    return { success: true };
  },
};

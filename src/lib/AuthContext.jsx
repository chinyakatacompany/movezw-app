import React, { createContext, useState, useContext, useEffect } from 'react';
import { toast as sonnerToast } from 'sonner';
import { Capacitor } from '@capacitor/core';
import { PushNotifications } from '@capacitor/push-notifications';
import { supabase } from '@/api/supabaseClient';
import { withTimeout } from '@/lib/withTimeout';
import { playNotificationChime, unlockAudioOnFirstGesture } from '@/lib/sound';

const AuthContext = createContext();

// Retain navigation for urgent driver notifications. Customer new-offer
// notifications are handled separately by CustomerOfferInbox below.
const AUTO_NAVIGATE_TYPES = new Set(['new_offer', 'offer_accepted']);
const profileCacheKey = (userId) => `movezw_profile_${userId}`;

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [isLoadingAuth, setIsLoadingAuth] = useState(true);
  const [isLoadingPublicSettings, setIsLoadingPublicSettings] = useState(false);
  const [authError, setAuthError] = useState(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [appPublicSettings] = useState({});
  const [autoNavigateLink, setAutoNavigateLink] = useState(null);

  const clearAutoNavigate = () => setAutoNavigateLink(null);

  const setActiveRole = (role) => {
    if (!user || user.role === 'admin') return;
    const roles = Array.isArray(user.account_roles) ? user.account_roles : [user.role];
    if (!roles.includes(role)) return;
    localStorage.setItem('movezw_login_role', role);
    setUser((current) => current ? { ...current, role } : current);
  };

  useEffect(() => {
    unlockAudioOnFirstGesture();
    checkUserAuth();

    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      if (session?.user) {
        loadUserProfile(session.user);
      } else {
        setUser(null);
        setIsAuthenticated(false);
        setAuthChecked(true);
        setIsLoadingAuth(false);
      }
    });

    return () => {
      listener?.subscription?.unsubscribe();
    };
  }, []);

  const loadUserProfile = async (authUser) => {
    try {
      let { data: profile, error } = await withTimeout(supabase
        .from('profiles')
        .select('*')
        .eq('id', authUser.id)
        .single());

      // Signup normally creates this row through handle_new_user(). If an
      // older/broken trigger ever left a valid Auth account without its app
      // profile, repair only the currently authenticated user's own row from
      // the trusted auth metadata instead of leaving them unable to log in.
      if (error?.code === 'PGRST116') {
        const repaired = await withTimeout(supabase.rpc('ensure_my_profile'));
        profile = repaired.data;
        error = repaired.error;
      }

      if (error) throw error;

      // Register.jsx stashes the phone number entered at signup here since it
      // isn't part of the auth payload; persist it into the profile once, on
      // the first login after email confirmation.
      let phone = profile?.phone || '';
      const pendingPhone = sessionStorage.getItem('movzw_signup_phone');
      if (pendingPhone && !phone) {
        const { error: phoneErr } = await withTimeout(supabase
          .from('profiles')
          .update({ phone: pendingPhone })
          .eq('id', authUser.id));
        if (!phoneErr) phone = pendingPhone;
        sessionStorage.removeItem('movzw_signup_phone');
      }

      // sessionStorage isn't cleared on logout, so a stale "driver" flag
      // left over from testing a driver signup earlier in this same browser
      // tab could silently promote an unrelated account that logs in
      // afterward (this happened — see git history). Register.jsx tags the
      // flag with the exact account id it belongs to, so it's only ever
      // applied below when that id matches the account actually logging in.
      // Account memberships are authoritative for portal access. Keep a
      // fallback to the legacy profile role while older deployments are live.
      let accountRoles = [profile?.role || 'customer'];
      const { data: memberships, error: membershipsError } = await withTimeout(
        supabase.from('account_memberships').select('role').eq('user_id', authUser.id)
      );
      if (!membershipsError && Array.isArray(memberships)) {
        accountRoles = memberships.map((membership) => membership.role)
          .filter((role) => ['customer', 'driver', 'fleet_owner'].includes(role));
      }
      if (profile?.role === 'admin') accountRoles = ['admin'];

      const pendingRole = sessionStorage.getItem('movzw_signup_role');
      const pendingRoleOwner = sessionStorage.getItem('movzw_signup_user_id');
      if (pendingRoleOwner === authUser.id && accountRoles.includes(pendingRole)) {
        localStorage.setItem('movezw_login_role', pendingRole);
      }

      const requestedRole = localStorage.getItem('movezw_login_role');
      const role = profile?.role === 'admin'
        ? 'admin'
        : accountRoles.includes(requestedRole)
          ? requestedRole
          : accountRoles.includes(profile?.role)
            ? profile.role
            : accountRoles[0] || 'customer';

      // Register.jsx requires the terms checkbox to submit, but can't persist
      // it itself (no session exists until after email confirmation) — so it
      // stashes intent here, tagged with the owner id like the role flag
      // above, and it's applied on the first real login. TermsGate still
      // catches anyone this doesn't reach (confirmed on a different
      // device/browser, or any pre-existing account from before this
      // feature shipped).
      let termsAcceptedAt = profile?.terms_accepted_at || null;
      const pendingTerms = sessionStorage.getItem('movzw_signup_terms_accepted');
      if (pendingTerms === '1' && pendingRoleOwner === authUser.id && !termsAcceptedAt) {
        const now = new Date().toISOString();
        const { error: termsErr } = await withTimeout(supabase
          .from('profiles')
          .update({ terms_accepted_at: now })
          .eq('id', authUser.id));
        if (!termsErr) termsAcceptedAt = now;
      }

      // customer-relogin (Login.jsx) assigns customers a synthetic,
      // never-emailed address ending in @relogin.movezw.internal purely so
      // it can reuse Supabase's email/password sign-in path — it's an
      // internal auth implementation detail, never a real address, so it
      // must never surface in the UI (Profile.jsx's email row, "from"
      // fields, etc.) the way a real driver email would.
      const realEmail = authUser.email && !authUser.email.endsWith('@relogin.movezw.internal') ? authUser.email : null;

      const nextUser = {
        id: authUser.id,
        email: realEmail,
        full_name: profile?.full_name || authUser.user_metadata?.full_name || '',
        phone,
        role,
        account_roles: accountRoles,
        is_suspended: profile?.is_suspended || false,
        terms_accepted_at: termsAcceptedAt,
      };
      setUser(nextUser);
      setIsAuthenticated(true);
      setAuthError(null);
      // The Supabase refresh token keeps the account signed in. This small
      // profile cache prevents a brief network outage during app startup
      // from making that valid signed-in session look logged out.
      localStorage.setItem(profileCacheKey(authUser.id), JSON.stringify(nextUser));
    } catch (err) {
      console.error('Failed to load profile:', err);
      try {
        const cached = JSON.parse(localStorage.getItem(profileCacheKey(authUser.id)) || 'null');
        if (cached?.id === authUser.id) {
          setUser(cached);
          setIsAuthenticated(true);
          setAuthError(null);
        } else {
          setAuthError({ type: 'unknown', message: err.message });
        }
      } catch {
        setAuthError({ type: 'unknown', message: err.message });
      }
    } finally {
      setIsLoadingAuth(false);
      setAuthChecked(true);
    }
  };

  const checkUserAuth = async () => {
    setIsLoadingAuth(true);
    try {
      const { data: { session } } = await withTimeout(supabase.auth.getSession());
      if (session?.user) {
        await loadUserProfile(session.user);
      } else {
        setUser(null);
        setIsAuthenticated(false);
        setAuthChecked(true);
        setIsLoadingAuth(false);
      }
    } catch (err) {
      setAuthError({ type: 'unknown', message: err.message });
      setIsLoadingAuth(false);
      setAuthChecked(true);
    }
  };

  const checkAppState = async () => {
    setIsLoadingPublicSettings(false);
    await checkUserAuth();
  };

  // Pop up a dismissible toast (with an audible chime) the moment a new
  // notification row is inserted for this user — covers both customer and
  // driver accounts since this listener runs for whoever is logged in.
  // Reusing the same toast id means a fresh popup replaces whatever's
  // currently showing instead of stacking up.
  useEffect(() => {
    if (!user?.id) return;
    const channel = supabase
      .channel(`notifications-popup-${user.id}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'notifications', filter: `user_id=eq.${user.id}` },
        (payload) => {
          const n = payload.new;
          // Customer bids have a persistent queue above the router. Do not
          // replace them with transient toasts or navigate away from forms.
          if (['driver_registered', 'job_ring', 'in_app_call', 'admin_group_call', 'return_load_match'].includes(n.type)) return;
          if (user.role === 'customer' && n.type === 'new_offer') return;
          if (user.role === 'driver' && n.type === 'job_assigned') return;
          playNotificationChime();
          sonnerToast(n.title, {
            id: 'notification-popup',
            description: n.message,
            action: n.link ? { label: 'View', onClick: () => { window.location.href = n.link; } } : undefined,
          });
          if (n.link && AUTO_NAVIGATE_TYPES.has(n.type)) {
            setAutoNavigateLink(n.link);
          }
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [user?.id, user?.role]);

  const logout = async () => {
    if (user?.id) localStorage.removeItem(profileCacheKey(user.id));
    if (user?.id && Capacitor.getPlatform() === 'android') {
      // Do not leave this phone subscribed to the old account after a real
      // logout. The default-on preference remains intact, so the next login
      // automatically registers a fresh token for the correct account.
      await supabase.from('device_push_tokens').delete().eq('user_id', user.id);
      await PushNotifications.unregister().catch(() => {});
    }
    await supabase.auth.signOut();
    setUser(null);
    setIsAuthenticated(false);
    window.location.href = '/login';
  };

  const navigateToLogin = () => {
    window.location.href = '/login';
  };

  return (
    <AuthContext.Provider value={{
      user,
      isAuthenticated,
      isLoadingAuth,
      isLoadingPublicSettings,
      authError,
      appPublicSettings,
      authChecked,
      logout,
      navigateToLogin,
      checkUserAuth,
      checkAppState,
      autoNavigateLink,
      clearAutoNavigate,
      setActiveRole
    }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};

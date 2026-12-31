import LocationOnOpen from "@/components/LocationOnOpen";
import AdminTrucks from "@/pages/AdminTrucks";
import AdminGroupCallPanel from '@/components/AdminGroupCallPanel';
import AdminGroupCalls from '@/pages/AdminGroupCalls';
import AttentionInbox from '@/components/AttentionInbox';
import JobCallPanel from '@/components/JobCallPanel';
import { useEffect } from 'react';
import { Toaster } from "@/components/ui/toaster"
import { QueryClientProvider } from '@tanstack/react-query'
import { queryClientInstance } from '@/lib/query-client'
import { BrowserRouter as Router, Route, Routes, Navigate, useNavigate, useLocation } from 'react-router-dom';
import PageNotFound from './lib/PageNotFound';
import { AuthProvider, useAuth } from '@/lib/AuthContext';
import UserNotRegisteredError from '@/components/UserNotRegisteredError';
import ScrollToTop from './components/ScrollToTop';
import ProtectedRoute from '@/components/ProtectedRoute';
import RoleGuard from '@/components/RoleGuard';
import AppLayout from '@/components/AppLayout';
import BusinessLayout from '@/components/BusinessLayout';
import AccountPortalSwitcher from '@/components/AccountPortalSwitcher';
import AdminLayout from '@/components/AdminLayout';
import Landing from '@/pages/Landing';
import Login from '@/pages/Login';
import Register from '@/pages/Register';
import ForgotPassword from '@/pages/ForgotPassword';
import ResetPassword from '@/pages/ResetPassword';
import RoleHome from '@/pages/RoleHome';
import CustomerDashboard from '@/pages/CustomerDashboard';
import CreateRequest from '@/pages/CreateRequest';
import RequestDetail from '@/pages/RequestDetail';
import CustomerHistory from '@/pages/CustomerHistory';
import DriverDashboard from '@/pages/DriverDashboard';
import DriverOnboarding from '@/pages/DriverOnboarding';
import BusinessOnboarding from '@/pages/BusinessOnboarding';
import BusinessDrivers from '@/pages/BusinessDrivers';
import BusinessLiveTracking from '@/pages/BusinessLiveTracking';
import BusinessSettings from '@/pages/BusinessSettings';
import BusinessDashboard from '@/pages/BusinessDashboard';
import BusinessJobs from '@/pages/BusinessJobs';
import BusinessJobAssignments from '@/pages/BusinessJobAssignments';
import BusinessExpenses from '@/pages/BusinessExpenses';
import BusinessWallet from '@/pages/BusinessWallet';
import FleetApprovalStatus from '@/pages/FleetApprovalStatus';
import FleetManagementDemo from '@/pages/FleetManagementDemo';
import DriverJobDetail from '@/pages/DriverJobDetail';
import DriverHistory from '@/pages/DriverHistory';
import AdminDashboard from '@/pages/AdminDashboard';
import AdminFleetApplications from '@/pages/AdminFleetApplications';
import AdminFleetSubscriptions from '@/pages/AdminFleetSubscriptions';
import AdminVerification from '@/pages/AdminVerification';
import AdminAssistedOnboarding from '@/pages/AdminAssistedOnboarding';
import AdminUsers from '@/pages/AdminUsers';
import AdminJobs from '@/pages/AdminJobs';
import AdminIssues from '@/pages/AdminIssues';
import AdminReports from '@/pages/AdminReports';
import AdminAnalytics from '@/pages/AdminAnalytics';
import AdminFinance from '@/pages/AdminFinance';
import AdminContent from '@/pages/AdminContent';
import AdminJobSettings from '@/pages/AdminJobSettings';
import NotificationSettings from '@/components/NotificationSettings';
import Notifications from '@/pages/Notifications';
import Profile from '@/pages/Profile';
import PaymentHistory from '@/pages/PaymentHistory';
import Support from '@/pages/Support';
import AlertSettings from '@/pages/AlertSettings';
import VehicleManagement from '@/pages/VehicleManagement';
import Terms from '@/pages/Terms';
import Privacy from '@/pages/Privacy';
import DeleteAccount from '@/pages/DeleteAccount';
import Messages from '@/pages/Messages';
import Chat from '@/pages/Chat';
import Wallet from '@/pages/Wallet';
import ReturnMarketplace from '@/pages/ReturnMarketplace';
import BookReturnLoad from '@/pages/BookReturnLoad';
import DriverReturnLoads from '@/pages/DriverReturnLoads';
import DriverLocationNotice from '@/components/DriverLocationNotice';
import DriverLocationPing from '@/components/DriverLocationPing';
import NativePushRegistration from '@/components/NativePushRegistration';
import ReturnDeliveryNavigation from '@/components/ReturnDeliveryNavigation';
import ReturnDeliveryProgress from '@/pages/ReturnDeliveryProgress';
import DriverJobInbox from '@/components/DriverJobInbox';
import CustomerOfferInbox from '@/components/CustomerOfferInbox';
import NativeAppBridge from '@/components/NativeAppBridge';
import ThemeLoader from '@/components/ThemeLoader';
import LoadingScreen from '@/components/LoadingScreen';
import PWAInstallPrompt from '@/components/PWAInstallPrompt';

const AuthenticatedApp = () => {
  const { isLoadingAuth, isLoadingPublicSettings, authError, checkUserAuth, navigateToLogin, autoNavigateLink, clearAutoNavigate } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  // Follow urgent notifications from AuthContext. Customer bids use the
  // persistent inbox and only navigate when the customer chooses View.
  useEffect(() => {
    if (!autoNavigateLink) return;
    navigate(autoNavigateLink);
    clearAutoNavigate();
  }, [autoNavigateLink, navigate, clearAutoNavigate]);

  // Show loading spinner while checking app public settings or auth
  if (isLoadingPublicSettings || isLoadingAuth) {
    return <LoadingScreen />;
  }

  // Handle authentication errors
  if (authError) {
    if (authError.type === 'user_not_registered') {
      return <UserNotRegisteredError />;
    } else if (authError.type === 'auth_required') {
      // Redirect to login automatically
      navigateToLogin();
      return null;
    }
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-4 bg-background p-6 text-center">
        <h1 className="text-xl font-semibold">Unable to load your account</h1>
        <p className="text-sm text-muted-foreground">Check your internet connection and try again.</p>
        <button type="button" onClick={() => { void checkUserAuth(); }} className="rounded-md bg-primary px-4 py-2 text-primary-foreground">Try again</button>
      </div>
    );
  }

  // Render the main app
  return (
    <>
    {(!location.pathname.startsWith("/business") || ["/business/onboarding", "/business/pending"].includes(location.pathname)) && <div className="fixed right-3 top-3 z-50"><AccountPortalSwitcher /></div>}
    <DriverLocationNotice />
    <DriverLocationPing />
    <NativePushRegistration />
    <ReturnDeliveryNavigation />
    <CustomerOfferInbox />
    <DriverJobInbox />
    <AttentionInbox />
    <JobCallPanel />
    <AdminGroupCallPanel />
    <Routes>
      <Route path="/landing" element={<Landing />} />
      <Route path="/terms" element={<Terms />} />
      <Route path="/privacy" element={<Privacy />} />
      <Route path="/delete-account" element={<DeleteAccount />} />
      <Route path="/login" element={<Login />} />
      <Route path="/register" element={<Register />} />
      <Route path="/forgot-password" element={<ForgotPassword />} />
      <Route path="/reset-password" element={<ResetPassword />} />

      {/* Role-based entry: logged-in users go to their dashboard, everyone else sees the landing page */}
      <Route path="/" element={
        <ProtectedRoute unauthenticatedElement={<Landing />} />
      }>
        <Route index element={<RoleHome />} />
      </Route>

      {/* Customer area */}
      <Route element={
        <ProtectedRoute unauthenticatedElement={<Navigate to="/login" replace />} />}>
        <Route element={
          <RoleGuard allow={["customer"]}>
            <AppLayout />
          </RoleGuard>
        }>
          <Route path="/customer" element={<CustomerDashboard />} />
          <Route path="/customer/new" element={<CreateRequest />} />
          <Route path="/customer/request/:id" element={<RequestDetail />} />
          <Route path="/customer/history" element={<CustomerHistory />} />
          <Route path="/customer/notifications" element={<Notifications />} />
          <Route path="/customer/profile" element={<Profile role="customer" />} />
        </Route>
      </Route>

      {/* Driver area */}
      <Route element={
        <ProtectedRoute unauthenticatedElement={<Navigate to="/login" replace />} />}>
        <Route element={
          <RoleGuard allow={["driver"]}>
            <AppLayout />
          </RoleGuard>
        }>
          <Route path="/driver" element={<DriverDashboard />} />
          <Route path="/driver/onboarding" element={<DriverOnboarding />} />
          <Route path="/driver/job/:id" element={<DriverJobDetail />} />
          <Route path="/driver/history" element={<DriverHistory />} />
          <Route path="/driver/notifications" element={<Notifications />} />
          <Route path="/driver/profile" element={<Profile role="driver" />} />
          <Route path="/vehicle-management" element={<VehicleManagement />} />
        </Route>
      </Route>

      {/* Shared (customer + driver) area */}
      <Route element={
        <ProtectedRoute unauthenticatedElement={<Navigate to="/login" replace />} />}>
        <Route element={
          <RoleGuard allow={["customer", "driver"]}>
            <AppLayout />
          </RoleGuard>
        }>
          <Route path="/payment-history" element={<PaymentHistory />} />
          <Route path="/support" element={<Support />} />
          <Route path="/alerts" element={<AlertSettings />} />
          <Route path="/messages" element={<Messages />} />
          <Route path="/wallet" element={<Wallet />} />
          <Route path="/return-loads" element={<ReturnMarketplace />} />
          <Route path="/return-loads/:id/book" element={<BookReturnLoad />} />
          <Route path="/return-loads/manage" element={<DriverReturnLoads />} />
          <Route path="/return-loads/delivery/:id" element={<ReturnDeliveryProgress />} />
        </Route>
      </Route>

      {/* Fleet account setup and approval */}
      <Route element={
        <ProtectedRoute unauthenticatedElement={<Navigate to="/login" replace />} />}>
        <Route path="/business/onboarding" element={
          <RoleGuard allow={["fleet_owner"]}><BusinessOnboarding /></RoleGuard>
        } />
        <Route path="/business/pending" element={
          <RoleGuard allow={["fleet_owner"]}><FleetApprovalStatus /></RoleGuard>
        } />
        <Route element={<RoleGuard allow={["fleet_owner"]}><BusinessLayout /></RoleGuard>}>
          <Route path="/business" element={
            <RoleGuard allow={["fleet_owner"]} requireActiveBusiness><BusinessDashboard /></RoleGuard>
          } />
          <Route path="/business/jobs" element={
            <RoleGuard allow={["fleet_owner"]} requireActiveBusiness><BusinessJobs /></RoleGuard>
          } />
          <Route path="/business/assignments" element={
            <RoleGuard allow={["fleet_owner"]} requireActiveBusiness><BusinessJobAssignments /></RoleGuard>
          } />
          <Route path="/business/drivers" element={
            <RoleGuard allow={["fleet_owner"]} requireActiveBusiness><BusinessDrivers /></RoleGuard>
          } />
          <Route path="/business/tracking" element={
            <RoleGuard allow={["fleet_owner"]} requireActiveBusiness><BusinessLiveTracking /></RoleGuard>
          } />
          <Route path="/business/expenses" element={
            <RoleGuard allow={["fleet_owner"]} requireActiveBusiness><BusinessExpenses /></RoleGuard>
          } />
          <Route path="/business/wallet" element={
            <RoleGuard allow={["fleet_owner"]} requireActiveBusiness><BusinessWallet /></RoleGuard>
          } />
          <Route path="/business/notifications" element={
            <RoleGuard allow={["fleet_owner"]} requireActiveBusiness><Notifications /></RoleGuard>
          } />
          <Route path="/business/settings" element={
            <RoleGuard allow={["fleet_owner"]} requireActiveBusiness><BusinessSettings /></RoleGuard>
          } />
        </Route>
      </Route>

      {/* Chat (full-screen, no app shell) */}
      <Route element={
        <ProtectedRoute unauthenticatedElement={<Navigate to="/login" replace />} />}>
        <Route path="/chat/:id" element={<RoleGuard allow={["customer", "driver", "admin"]}><Chat /></RoleGuard>} />
      </Route>

      {/* Admin area */}
      <Route element={
        <ProtectedRoute unauthenticatedElement={<Navigate to="/login" replace />} />}>
        <Route element={
          <RoleGuard allow={["admin"]}>
            <AdminLayout />
          </RoleGuard>
        }>
          <Route path="/admin" element={<AdminDashboard />} />
          <Route path="/admin/notifications" element={<>
            <div className="p-4 pb-0"><NotificationSettings description="Receive every new job alert on this device, including jobs outside driver routes." /></div>
            <Notifications />
          </>} />
          <Route path="/admin/issues" element={<AdminIssues />} />
          <Route path="/admin/verification" element={<AdminVerification />} />
          <Route path="/admin/fleet-applications" element={<AdminFleetApplications />} />
          <Route path="/admin/fleet-subscriptions" element={<AdminFleetSubscriptions />} />
          <Route path="/admin/verification/:userId/onboard" element={<AdminAssistedOnboarding />} />
          <Route path="/admin/users" element={<AdminUsers />} />
          <Route path="/admin/jobs" element={<AdminJobs />} />
          <Route path="/admin/trucks" element={<AdminTrucks />} />
          <Route path="/admin/analytics" element={<AdminAnalytics />} />
          <Route path="/admin/reports" element={<AdminReports />} />
          <Route path="/admin/finance" element={<AdminFinance />} />
          <Route path="/admin/content" element={<AdminContent />} />
          <Route path="/admin/job-settings" element={<AdminJobSettings />} />
          <Route path="/admin/calls" element={<AdminGroupCalls />} />
          <Route path="/admin/messages" element={<Messages />} />
        </Route>
      </Route>

      <Route path="*" element={<PageNotFound />} />
    </Routes>
    </>
  );
};


function App() {
  if (import.meta.env.DEV && import.meta.env.VITE_FLEET_DEMO_ONLY === "true") {
    return (
      <Router>
        <Routes>
          <Route path="/" element={<Landing />} />
          <Route path="/landing" element={<Landing />} />
          <Route path="/register" element={<Register />} />
          <Route path="/fleet-demo" element={<FleetManagementDemo />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Router>
    );
  }

  return (
    <AuthProvider>
      <ThemeLoader />
      <QueryClientProvider client={queryClientInstance}>
        <Router>
          <ScrollToTop />
          <NativeAppBridge />
          <PWAInstallPrompt />
          <LocationOnOpen />
          {import.meta.env.DEV ? (
            <Routes>
              <Route path="/fleet-demo" element={<FleetManagementDemo />} />
              <Route path="*" element={<AuthenticatedApp />} />
            </Routes>
          ) : (
            <AuthenticatedApp />
          )}
        </Router>
        <Toaster />
      </QueryClientProvider>
    </AuthProvider>
  )
}

export default App

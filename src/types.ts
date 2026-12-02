import type { CandleTimeframe } from './timeframes';
export type { CandleTimeframe };

export interface PlatformLimits {
  minDeposit: number;
  maxDeposit: number;
  minWithdrawal: number;
  minTrade: number;
  maxTrade: number;
  demoStartingBalance: number;
}

export interface PlatformCompliance {
  realMoneyEnabled: boolean;
  realTradingEnabled: boolean;
  requireDepositScreenshot: boolean;
  platformNotice: string;
}

export interface PaymentMethod {
  id: number;
  code: string;
  name: string;
  account_label: string;
  account_value: string;
  channel_type: string;
  verification_status: 'PENDING_VERIFICATION' | 'VERIFIED';
  verified_by_username?: string | null;
  verified_at?: string | null;
  is_active: number;
  instructions: string;
  min_deposit: number;
  max_deposit: number;
  display_order: number;
  qr_image_data_url?: string | null;
  updated_at?: string;
}

export interface Asset {
  id: number;
  symbol: string;
  name: string;
  category: string;
  payout_rate: number;
  base_price: number;
  is_active?: number;
}

export interface Candle {
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface CandlesResponse {
  asset: Asset;
  currentPrice: number;
  timeframe: CandleTimeframe;
  intervalSeconds: number;
  serverTime: number;
  hasSufficientHistory: boolean;
  candles: Candle[];
}

export interface PublicConfig {
  limits: PlatformLimits;
  compliance: PlatformCompliance;
  paymentMethods: PaymentMethod[];
  assets: Asset[];
  livePrices: Record<string, number>;
}

export interface UserProfile {
  id: number;
  user_id: number;
  full_name: string;
  phone: string;
  country: string;
  nid_number: string;
  address: string;
  avatar_data_url?: string;
  updated_at: string;
}

export interface DemoAccount {
  id: number;
  user_id: number;
  currency: string;
  balance: number;
  total_deposited: number;
  total_pnl: number;
  updated_at: string;
}

export interface RealWallet {
  id: number;
  user_id: number;
  currency: string;
  balance: number;
  locked_balance: number;
  total_balance?: number;
  reserved_balance?: number;
  available_balance?: number;
  is_unlocked: number;
  compliance_approved: number;
  updated_at: string;
}

export type RealWalletLedgerEntryType =
  | 'ADMIN_CREDIT'
  | 'ADMIN_DEBIT'
  | 'VERIFIED_DEPOSIT'
  | 'WITHDRAWAL_RESERVE'
  | 'WITHDRAWAL_PAID'
  | 'WITHDRAWAL_REJECT_RELEASE';

export interface RealWalletLedgerEntry {
  id: number;
  user_id: number;
  username?: string;
  account_uid?: string;
  entry_type: RealWalletLedgerEntryType;
  amount: number;
  total_before: number;
  total_after: number;
  reserved_before: number;
  reserved_after: number;
  available_before: number;
  available_after: number;
  reference_type: string;
  reference_id: string;
  description: string;
  admin_id?: number | null;
  admin_username?: string | null;
  created_at: string;
}

export interface BalanceAdjustment {
  id: number;
  user_id: number;
  account_uid?: string;
  username?: string;
  admin_username?: string;
  wallet_type: 'DEMO' | 'REAL';
  adjustment_type?: string;
  previous_balance: number;
  new_balance: number;
  adjustment_amount: number;
  reason: string;
  created_at: string;
}

export interface AccountPermissions {
  canTrade: boolean;
  canDeposit: boolean;
  canWithdraw: boolean;
}

export type AccountStatusAction =
  | 'SUSPEND'
  | 'DISABLE'
  | 'ACTIVATE'
  | 'REACTIVATE'
  | 'RESTRICT';

export interface UserSummaryMetrics {
  totalUsers: number;
  activeUsers: number;
  suspendedUsers: number;
  disabledUsers: number;
  restrictedUsers: number;
  deletedUsers?: number;
  recentlyRegisteredUsers: number;
}

export interface AccountStatusAuditLog {
  id: number;
  target_user_id: number;
  target_username: string;
  target_account_uid: string;
  previous_status: string;
  new_status: string;
  action_type: string;
  admin_id: number;
  admin_username: string;
  reason: string;
  ip_address: string;
  created_at: string;
}

export interface UserSessionData {
  user: {
    id: number;
    account_uid: string;
    username: string;
    email: string;
    status: string;
    status_reason?: string;
    is_permanently_restricted?: number;
    is_deleted?: number;
    deleted_at?: string | null;
    permissions?: AccountPermissions;
    kyc_status: string;
    is_demo_sandbox?: number;
    created_at?: string;
  };
  profile: UserProfile;
  demoAccount: DemoAccount;
  realWallet: RealWallet;
  balanceAdjustments: BalanceAdjustment[];
  realWalletLedger?: RealWalletLedgerEntry[];
}

export interface DeletionEligibilityResponse {
  eligible: boolean;
  blockers: string[];
  summary: {
    pendingDeposits: number;
    pendingWithdrawals: number;
    openTrades: number;
    realBalance: number;
    realReserved: number;
    demoBalance: number;
  };
}

export interface TradePosition {
  id: number;
  user_id: number;
  username?: string;
  asset_id: number;
  asset_symbol: string;
  direction: 'UP' | 'DOWN';
  amount: number;
  payout_rate: number;
  potential_payout: number;
  entry_price: number;
  exit_price: number | null;
  duration_seconds: number;
  status: 'OPEN' | 'WON' | 'LOST' | 'REFUNDED';
  profit_loss: number;
  opened_at: number;
  expires_at: number;
  settled_at: number | null;
  wallet_type?: 'DEMO' | 'REAL';
}

export interface TradingHistoryEntry {
  id: number;
  user_id: number;
  wallet_type: 'DEMO' | 'REAL';
  trade_ref_id: number;
  asset_symbol: string;
  direction: 'UP' | 'DOWN';
  amount: number;
  entry_price: number;
  exit_price: number;
  outcome: 'WON' | 'LOST' | 'REFUNDED';
  profit_loss: number;
  balance_after: number;
  closed_at: string;
}

export interface DepositRequest {
  id: number;
  user_id: number;
  account_uid?: string;
  username?: string;
  email?: string;
  wallet_type: 'DEMO' | 'REAL';
  payment_method_id: number;
  payment_method_name: string;
  amount: number;
  sender_account?: string;
  transaction_id: string;
  screenshot_data_url?: string | null;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'INFO_REQUESTED';
  admin_notes?: string;
  rejection_reason?: string;
  info_request_note?: string;
  reviewed_by_username?: string | null;
  created_at: string;
  reviewed_at?: string | null;
}

export interface SupportTicket {
  id: number;
  user_id: number;
  username?: string;
  email?: string;
  account_uid?: string;
  category: string;
  subject: string;
  message: string;
  status: 'OPEN' | 'REPLIED' | 'CLOSED';
  admin_reply: string;
  created_at: string;
  updated_at: string;
}

export interface RewardsStats {
  accountUid: string;
  kycStatus: string;
  totalTrades: number;
  wonTrades: number;
  totalVolume: number;
  approvedDeposits: number;
}

export interface WithdrawalRequest {
  id: number;
  user_id: number;
  account_uid?: string;
  username?: string;
  email?: string;
  wallet_type: 'DEMO' | 'REAL';
  payment_method_id: number;
  payment_method_name: string;
  destination_account: string;
  amount: number;
  is_reserved?: number;
  user_note?: string;
  status: 'PENDING' | 'APPROVED' | 'PAID' | 'REJECTED';
  admin_notes?: string;
  rejection_reason?: string;
  payment_reference?: string;
  payment_proof_url?: string | null;
  reviewed_by_username?: string | null;
  paid_by_username?: string | null;
  created_at: string;
  reviewed_at?: string | null;
  paid_at?: string | null;
}

export interface AppNotification {
  id: number;
  recipient_type: 'USER' | 'ADMIN';
  recipient_id: number;
  category: string;
  title: string;
  message: string;
  is_read: number;
  created_at: string;
}

export interface AdminUserRecord {
  id: number;
  username: string;
  email: string;
  roleName: string;
  totpEnabled?: boolean;
  totp_enabled?: number;
  permissions?: string[];
  is_active?: number;
  role_name?: string;
  role_description?: string;
  failed_attempts?: number;
  last_login_at?: string;
  created_at?: string;
}

export interface AdminDashboardStats {
  totalUsers: number;
  activeUsers: number;
  suspendedUsers?: number;
  disabledUsers?: number;
  deletedUsers?: number;
  pendingDeposits: number;
  approvedDeposits: number;
  rejectedDeposits: number;
  totalVerifiedDeposits: number;
  totalDemoDeposits: number;
  totalDemoBalances: number;
  totalDemoVolume: number;
}

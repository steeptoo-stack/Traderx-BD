import React, { useEffect, useState } from 'react';
import { Eye, Lock, MinusCircle, Plus, PlusCircle, ShieldAlert, ShieldCheck, Trash2, Upload } from 'lucide-react';
import { api, formatBDT } from '../api';
import type {
  AccountPermissions,
  BalanceAdjustment,
  DepositRequest,
  PaymentMethod,
  RealWalletLedgerEntry,
} from '../types';

/* -------------------------------------------------------------------------- */
/* DEPOSIT REQUESTS VIEW                                                      */
/* -------------------------------------------------------------------------- */

interface AdminDepositsViewProps {
  deposits: DepositRequest[];
  statusFilter: string;
  onChangeStatusFilter: (s: string) => void;
  onRefresh: () => void;
}

export const AdminDepositsView: React.FC<AdminDepositsViewProps> = ({
  deposits,
  statusFilter,
  onChangeStatusFilter,
  onRefresh,
}) => {
  const [selectedDeposit, setSelectedDeposit] = useState<DepositRequest | null>(null);
  const [adminNotes, setAdminNotes] = useState('');
  const [rejectionReason, setRejectionReason] = useState('');
  const [infoRequestNote, setInfoRequestNote] = useState('');
  const [verifiedProviderRecord, setVerifiedProviderRecord] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [screenshotModal, setScreenshotModal] = useState<string | null>(null);

  const handleApprove = async (dep: DepositRequest) => {
    setActionError(null);
    setActionSuccess(null);
    try {
      await api.admin.approveDeposit(dep.id, {
        adminNotes,
        verifiedProviderRecord: dep.wallet_type === 'REAL' ? verifiedProviderRecord : true,
      });
      setActionSuccess(
        `Deposit #${dep.id} approved and ${formatBDT(dep.amount)} credited to ${dep.username}'s ${dep.wallet_type} wallet.`
      );
      setSelectedDeposit(null);
      setAdminNotes('');
      setVerifiedProviderRecord(false);
      onRefresh();
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : 'Approval failed.');
    }
  };

  const handleReject = async (dep: DepositRequest) => {
    setActionError(null);
    setActionSuccess(null);
    try {
      await api.admin.rejectDeposit(dep.id, { rejectionReason, adminNotes });
      setActionSuccess(`Deposit #${dep.id} rejected and user notified.`);
      setSelectedDeposit(null);
      setRejectionReason('');
      setAdminNotes('');
      onRefresh();
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : 'Rejection failed.');
    }
  };

  const handleRequestInfo = async (dep: DepositRequest) => {
    setActionError(null);
    setActionSuccess(null);
    try {
      await api.admin.requestDepositInfo(dep.id, { infoRequestNote, adminNotes });
      setActionSuccess(`Additional information requested from ${dep.username}.`);
      setSelectedDeposit(null);
      setInfoRequestNote('');
      onRefresh();
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : 'Request info failed.');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-display font-bold text-slate-100">Deposit Requests</h2>
          <p className="text-xs text-slate-400">
            Verify transaction IDs and provider records before crediting any wallet. Duplicate transaction IDs are automatically blocked.
          </p>
        </div>
        <div className="flex items-center gap-1 p-1 bg-[#0A0E17] border border-slate-800 rounded-lg">
          {['ALL', 'PENDING', 'INFO_REQUESTED', 'APPROVED', 'REJECTED'].map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => onChangeStatusFilter(st)}
              className={`px-2.5 py-1 text-xs rounded transition-colors whitespace-nowrap ${
                statusFilter === st
                  ? 'bg-slate-800 text-slate-100'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {st}
            </button>
          ))}
        </div>
      </div>

      {actionError && (
        <div className="p-3 rounded-lg bg-rose-950/50 border border-rose-800/60 text-xs text-rose-200">
          {actionError}
        </div>
      )}
      {actionSuccess && (
        <div className="p-3 rounded-lg bg-emerald-950/40 border border-emerald-800/60 text-xs text-emerald-200">
          {actionSuccess}
        </div>
      )}

      <div className="bg-[#111827] border border-slate-800/80 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          {deposits.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              No deposit requests match the selected filter.
            </div>
          ) : (
            <table className="w-full text-left text-xs">
              <thead className="text-slate-400 border-b border-slate-800/80">
                <tr>
                  <th className="py-2.5 px-3 font-medium">ID / User</th>
                  <th className="py-2.5 px-3 font-medium">Email</th>
                  <th className="py-2.5 px-3 font-medium">Wallet / Method</th>
                  <th className="py-2.5 px-3 font-medium text-right">Amount</th>
                  <th className="py-2.5 px-3 font-medium">Transaction ID</th>
                  <th className="py-2.5 px-3 font-medium">Proof</th>
                  <th className="py-2.5 px-3 font-medium">Submitted</th>
                  <th className="py-2.5 px-3 font-medium">Status</th>
                  <th className="py-2.5 px-3 font-medium text-right">Review</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {deposits.map((d) => (
                  <tr key={d.id} className="hover:bg-slate-800/30">
                    <td className="py-2.5 px-3">
                      <div className="font-medium text-slate-100">{d.username}</div>
                      <div className="text-[11px] font-mono text-slate-500">
                        {d.account_uid || `#${d.user_id}`} · Req #{d.id}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-slate-300">{d.email}</td>
                    <td className="py-2.5 px-3">
                      <div className="text-slate-200">{d.payment_method_name}</div>
                      <div className="text-[11px] text-slate-500">
                        {d.wallet_type} · From: <span className="font-mono text-slate-400">{d.sender_account || '—'}</span>
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-100">
                      {formatBDT(d.amount, true)}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-200">{d.transaction_id}</td>
                    <td className="py-2.5 px-3">
                      {d.screenshot_data_url ? (
                        <button
                          type="button"
                          onClick={() => setScreenshotModal(d.screenshot_data_url!)}
                          className="inline-flex items-center gap-1 text-blue-400 hover:text-blue-300"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>View</span>
                        </button>
                      ) : (
                        <span className="text-slate-500">None</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-400">{d.created_at}</td>
                    <td
                      className={`py-2.5 px-3 font-medium ${
                        d.status === 'APPROVED'
                          ? 'text-emerald-400'
                          : d.status === 'REJECTED'
                          ? 'text-rose-400'
                          : 'text-amber-400'
                      }`}
                    >
                      {d.status}
                    </td>
                    <td className="py-2.5 px-3 text-right">
                      {d.status === 'PENDING' || d.status === 'INFO_REQUESTED' ? (
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedDeposit(d);
                            setAdminNotes(d.admin_notes || '');
                            setVerifiedProviderRecord(false);
                            setActionError(null);
                          }}
                          className="px-2.5 py-1 rounded bg-blue-600/20 border border-blue-500/50 text-blue-300 hover:bg-blue-600/30"
                        >
                          Review
                        </button>
                      ) : (
                        <span className="text-slate-500">{d.reviewed_by_username || 'Finalized'}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Review Drawer / Panel */}
      {selectedDeposit && (
        <div className="bg-[#111827] border border-blue-500/40 rounded-lg p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-800 pb-3">
            <div>
              <h3 className="text-sm font-display font-semibold text-slate-100">
                Review Deposit #{selectedDeposit.id} — {selectedDeposit.username} (
                {formatBDT(selectedDeposit.amount, true)})
              </h3>
              <p className="text-xs text-slate-400 font-mono mt-0.5">
                {selectedDeposit.payment_method_name} · Sender: {selectedDeposit.sender_account || '—'} · TxID: {selectedDeposit.transaction_id} · Target:{' '}
                {selectedDeposit.wallet_type} Wallet
              </p>
            </div>
            <button
              type="button"
              onClick={() => setSelectedDeposit(null)}
              className="text-xs text-slate-400 hover:text-slate-200"
            >
              Close
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-3">
              <div>
                <label className="block text-xs text-slate-300 mb-1">Internal Admin Notes</label>
                <textarea
                  rows={2}
                  value={adminNotes}
                  onChange={(e) => setAdminNotes(e.target.value)}
                  placeholder="Optional reconciliation notes..."
                  className="w-full bg-[#0A0E17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-100 outline-none"
                />
              </div>

              {selectedDeposit.wallet_type === 'REAL' && (
                <label className="flex items-start gap-2 text-xs text-amber-200 bg-amber-950/30 border border-amber-700/50 p-3 rounded-lg cursor-pointer">
                  <input
                    type="checkbox"
                    checked={verifiedProviderRecord}
                    onChange={(e) => setVerifiedProviderRecord(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span>
                    I confirm this real-money transaction was verified directly against authorized payment-provider records.
                  </span>
                </label>
              )}

              <button
                type="button"
                onClick={() => handleApprove(selectedDeposit)}
                className="w-full py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold transition-colors"
              >
                Approve & Credit {selectedDeposit.wallet_type} Wallet
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs text-slate-300 mb-1">
                  Rejection Reason (required to reject)
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={rejectionReason}
                    onChange={(e) => setRejectionReason(e.target.value)}
                    placeholder="e.g. Transaction ID not found in provider ledger"
                    className="flex-1 bg-[#0A0E17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-100 outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => handleReject(selectedDeposit)}
                    className="px-3 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold shrink-0"
                  >
                    Reject
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs text-slate-300 mb-1">
                  Request Additional Information
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={infoRequestNote}
                    onChange={(e) => setInfoRequestNote(e.target.value)}
                    placeholder="e.g. Please attach clearer payment receipt"
                    className="flex-1 bg-[#0A0E17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-100 outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => handleRequestInfo(selectedDeposit)}
                    className="px-3 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold shrink-0"
                  >
                    Ask User
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {screenshotModal && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
          <div className="bg-[#111827] border border-slate-700 rounded-lg p-4 max-w-xl w-full space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-sm font-display font-semibold text-slate-100">
                Payment Screenshot Proof
              </span>
              <button
                type="button"
                onClick={() => setScreenshotModal(null)}
                className="text-xs text-slate-400 hover:text-slate-200"
              >
                Close
              </button>
            </div>
            <img
              src={screenshotModal}
              alt="Deposit payment proof"
              className="max-h-[70vh] mx-auto rounded object-contain"
            />
          </div>
        </div>
      )}
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* PAYMENT METHODS MANAGEMENT                                                 */
/* -------------------------------------------------------------------------- */

interface AdminPaymentMethodsViewProps {
  methods: PaymentMethod[];
  onRefresh: () => void;
}

export const AdminPaymentMethodsView: React.FC<AdminPaymentMethodsViewProps> = ({
  methods,
  onRefresh,
}) => {
  const [editing, setEditing] = useState<PaymentMethod | null>(null);
  const [editAccount, setEditAccount] = useState('');
  const [editInstructions, setEditInstructions] = useState('');
  const [editActive, setEditActive] = useState(false);

  const [newCode, setNewCode] = useState('');
  const [newName, setNewName] = useState('');
  const [newLabel, setNewLabel] = useState('Account / UID');
  const [newValue, setNewValue] = useState('');
  const [newInstructions, setNewInstructions] = useState('');

  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setMsg(null);
    setErr(null);
    try {
      const res = await api.admin.updatePaymentMethod(editing.id, {
        accountValue: editAccount,
        instructions: editInstructions,
        isActive: editActive,
      });
      setMsg(
        res.accountChanged
          ? `${editing.name} updated. Account change requires re-verification before activating live deposits.`
          : `${editing.name} configuration saved.`
      );
      setEditing(null);
      onRefresh();
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : 'Update failed.');
    }
  };

  const handleVerifyMethod = async (m: PaymentMethod) => {
    setMsg(null);
    setErr(null);
    try {
      await api.admin.verifyPaymentMethod(m.id, {
        channelType: 'COMMERCIAL_VERIFIED',
        activateImmediately: true,
        ownershipConfirmed: true,
      });
      setMsg(`${m.name} ownership & commercial channel verified and activated.`);
      onRefresh();
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : 'Verification failed.');
    }
  };

  const handleAddMethod = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    setErr(null);
    try {
      await api.admin.addPaymentMethod({
        code: newCode,
        name: newName,
        accountLabel: newLabel,
        accountValue: newValue,
        instructions: newInstructions,
      });
      setMsg(`Added ${newName} as pending verification.`);
      setNewCode('');
      setNewName('');
      setNewValue('');
      setNewInstructions('');
      onRefresh();
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : 'Failed to add method.');
    }
  };

  const handleDelete = async (id: number) => {
    setMsg(null);
    setErr(null);
    try {
      await api.admin.deletePaymentMethod(id);
      setMsg('Payment method deleted.');
      onRefresh();
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : 'Cannot delete payment method.');
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-lg font-display font-bold text-slate-100">Payment Methods Management</h2>
        <p className="text-xs text-slate-400">
          Configure Binance UID, bKash, Nagad, Rocket, and commercial channels. Verify channel ownership before activating customer deposits.
        </p>
      </div>

      {err && (
        <div className="p-3 rounded-lg bg-rose-950/50 border border-rose-800/60 text-xs text-rose-200">
          {err}
        </div>
      )}
      {msg && (
        <div className="p-3 rounded-lg bg-emerald-950/40 border border-emerald-800/60 text-xs text-emerald-200">
          {msg}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {methods.map((m) => (
          <div
            key={m.id}
            className="bg-[#111827] border border-slate-800/80 rounded-lg p-4 space-y-3"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="font-display font-semibold text-base text-slate-100">{m.name}</div>
                <div className="text-xs text-slate-400">
                  {m.account_label}: <span className="font-mono text-slate-200">{m.account_value}</span>
                </div>
              </div>
              <div className="text-right text-xs">
                <div
                  className={
                    m.verification_status === 'VERIFIED' ? 'text-emerald-400' : 'text-amber-400'
                  }
                >
                  {m.verification_status}
                </div>
                <div className={m.is_active ? 'text-emerald-400' : 'text-slate-500'}>
                  {m.is_active ? 'Enabled' : 'Disabled'}
                </div>
              </div>
            </div>

            <p className="text-xs text-slate-400 line-clamp-2">{m.instructions}</p>

            <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-800/80">
              <button
                type="button"
                onClick={() => {
                  setEditing(m);
                  setEditAccount(m.account_value);
                  setEditInstructions(m.instructions);
                  setEditActive(m.is_active === 1);
                }}
                className="px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-xs text-slate-200"
              >
                Edit Details
              </button>
              {m.verification_status !== 'VERIFIED' && (
                <button
                  type="button"
                  onClick={() => handleVerifyMethod(m)}
                  className="px-3 py-1.5 rounded bg-emerald-600/20 border border-emerald-500/50 hover:bg-emerald-600/30 text-xs text-emerald-300"
                >
                  Verify Ownership & Activate
                </button>
              )}
              <button
                type="button"
                onClick={() => handleDelete(m.id)}
                className="ml-auto p-1.5 text-slate-500 hover:text-rose-400"
                title="Delete unused payment method"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        ))}
      </div>

      {editing && (
        <form
          onSubmit={handleSaveEdit}
          className="bg-[#111827] border border-blue-500/40 rounded-lg p-5 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-display font-semibold text-slate-100">
              Edit {editing.name}
            </h3>
            <button
              type="button"
              onClick={() => setEditing(null)}
              className="text-xs text-slate-400 hover:text-slate-200"
            >
              Cancel
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-300 mb-1">{editing.account_label}</label>
              <input
                type="text"
                value={editAccount}
                onChange={(e) => setEditAccount(e.target.value)}
                required
                className="w-full bg-[#0A0E17] border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-slate-100 outline-none"
              />
            </div>
            <div className="flex items-end">
              <label className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer pb-2">
                <input
                  type="checkbox"
                  checked={editActive}
                  onChange={(e) => setEditActive(e.target.checked)}
                />
                <span>Enable Payment Method (requires VERIFIED status)</span>
              </label>
            </div>
          </div>
          <div>
            <label className="block text-xs text-slate-300 mb-1">Payment Instructions</label>
            <textarea
              rows={2}
              value={editInstructions}
              onChange={(e) => setEditInstructions(e.target.value)}
              className="w-full bg-[#0A0E17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-100 outline-none"
            />
          </div>
          <button
            type="submit"
            className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold"
          >
            Save Configuration
          </button>
        </form>
      )}

      {/* Add Payment Method */}
      <form
        onSubmit={handleAddMethod}
        className="bg-[#111827] border border-slate-800/80 rounded-lg p-5 space-y-3"
      >
        <div className="flex items-center gap-2 text-sm font-display font-semibold text-slate-100">
          <Plus className="w-4 h-4 text-blue-400" />
          <span>Add New Payment Method</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
          <input
            type="text"
            placeholder="Code (e.g. UPAY)"
            value={newCode}
            onChange={(e) => setNewCode(e.target.value)}
            required
            className="bg-[#0A0E17] border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-slate-100 outline-none"
          />
          <input
            type="text"
            placeholder="Display Name"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            required
            className="bg-[#0A0E17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-100 outline-none"
          />
          <input
            type="text"
            placeholder="Account Label"
            value={newLabel}
            onChange={(e) => setNewLabel(e.target.value)}
            required
            className="bg-[#0A0E17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-100 outline-none"
          />
          <input
            type="text"
            placeholder="Account Number / UID"
            value={newValue}
            onChange={(e) => setNewValue(e.target.value)}
            required
            className="bg-[#0A0E17] border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-slate-100 outline-none"
          />
        </div>
        <input
          type="text"
          placeholder="Instructions shown to users"
          value={newInstructions}
          onChange={(e) => setNewInstructions(e.target.value)}
          className="w-full bg-[#0A0E17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-100 outline-none"
        />
        <button
          type="submit"
          className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-100"
        >
          Add Payment Method
        </button>
      </form>
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* QR CODE MANAGEMENT                                                         */
/* -------------------------------------------------------------------------- */

interface AdminQrViewProps {
  methods: PaymentMethod[];
  qrCodes: Array<{
    id: number;
    payment_method_id: number;
    payment_method_name: string;
    label: string;
    image_data_url: string;
    is_active: number;
    uploaded_by_username: string;
    created_at: string;
  }>;
  onRefresh: () => void;
}

export const AdminQrView: React.FC<AdminQrViewProps> = ({ methods, qrCodes, onRefresh }) => {
  const [methodId, setMethodId] = useState<number>(methods[0]?.id || 1);
  const [label, setLabel] = useState('Official Payment QR');
  const [previewUrl, setPreviewUrl] = useState<string>('');
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const handleFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setErr('Only PNG, JPEG, or WebP images are permitted.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') setPreviewUrl(reader.result);
    };
    reader.readAsDataURL(file);
  };

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    setErr(null);
    if (!previewUrl) {
      setErr('Select a QR image file first.');
      return;
    }
    try {
      await api.admin.uploadQrCode({ paymentMethodId: methodId, label, imageDataUrl: previewUrl });
      setMsg('QR code uploaded and activated for the selected payment method.');
      setPreviewUrl('');
      onRefresh();
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : 'Upload failed.');
    }
  };

  const handleDelete = async (id: number) => {
    await api.admin.deleteQrCode(id);
    onRefresh();
  };

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-lg font-display font-bold text-slate-100">QR Code Management</h2>
        <p className="text-xs text-slate-400">
          Upload or replace QR codes for Binance, bKash, Nagad, and Rocket. Active QR codes appear immediately on the user Deposit page.
        </p>
      </div>

      <form
        onSubmit={handleUpload}
        className="bg-[#111827] border border-slate-800/80 rounded-lg p-5 space-y-4"
      >
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block text-xs text-slate-300 mb-1">Payment Method</label>
            <select
              value={methodId}
              onChange={(e) => setMethodId(Number(e.target.value))}
              className="w-full bg-[#0A0E17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-100 outline-none"
            >
              {methods.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name} ({m.account_value})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs text-slate-300 mb-1">QR Label</label>
            <input
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              className="w-full bg-[#0A0E17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-100 outline-none"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-300 mb-1">QR Image File</label>
            <label className="flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-[#0A0E17] border border-dashed border-slate-700 hover:border-slate-500 cursor-pointer text-xs text-blue-400">
              <Upload className="w-3.5 h-3.5" />
              <span>{previewUrl ? 'Image Ready' : 'Select PNG / JPG'}</span>
              <input type="file" accept="image/png,image/jpeg,image/webp" onChange={handleFile} className="hidden" />
            </label>
          </div>
        </div>

        {previewUrl && (
          <img src={previewUrl} alt="QR preview" className="w-28 h-28 object-contain rounded bg-white p-1.5" />
        )}
        {err && <p className="text-xs text-rose-400">{err}</p>}
        {msg && <p className="text-xs text-emerald-400">{msg}</p>}

        <button
          type="submit"
          className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold"
        >
          Upload & Activate QR Code
        </button>
      </form>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {qrCodes.map((qr) => (
          <div key={qr.id} className="bg-[#111827] border border-slate-800/80 rounded-lg p-4 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-100">{qr.payment_method_name}</span>
              <span className={qr.is_active ? 'text-emerald-400' : 'text-slate-500'}>
                {qr.is_active ? 'Active' : 'Archived'}
              </span>
            </div>
            <img
              src={qr.image_data_url}
              alt={qr.label}
              className="w-full h-36 object-contain rounded bg-white p-2"
            />
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span>{qr.label}</span>
              <button
                type="button"
                onClick={() => handleDelete(qr.id)}
                className="text-rose-400 hover:text-rose-300"
              >
                Delete
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* WALLET & BALANCE MANAGEMENT (ADMIN CREDIT / DEBIT / LOCK / DEMO)           */
/* -------------------------------------------------------------------------- */

interface AdminBalanceViewProps {
  users: Array<Record<string, unknown>>;
  adjustments: BalanceAdjustment[];
  ledger?: RealWalletLedgerEntry[];
  isSuperAdmin?: boolean;
  onSearch: (q: string) => void;
  onRefresh: () => void;
}

export const AdminBalanceView: React.FC<AdminBalanceViewProps> = ({
  users,
  adjustments,
  ledger = [],
  isSuperAdmin = false,
  onSearch,
  onRefresh,
}) => {
  const [search, setSearch] = useState('');
  const [selectedUserId, setSelectedUserId] = useState<number | null>(null);
  const [actionTab, setActionTab] = useState<'CREDIT_REAL' | 'DEBIT_REAL' | 'CONTROLS' | 'DEMO'>('CREDIT_REAL');
  const [historyTab, setHistoryTab] = useState<'REAL_LEDGER' | 'ADJUSTMENTS'>('REAL_LEDGER');

  // Admin Credit / Real Debit fields
  const [creditAmount, setCreditAmount] = useState('');
  const [creditReason, setCreditReason] = useState('');
  const [debitAmount, setDebitAmount] = useState('');
  const [debitReason, setDebitReason] = useState('');

  // Wallet Lock & Permissions controls
  const [ctlUnlocked, setCtlUnlocked] = useState(false);
  const [ctlCanWithdraw, setCtlCanWithdraw] = useState(true);
  const [ctlCanDeposit, setCtlCanDeposit] = useState(true);
  const [ctlReason, setCtlReason] = useState('');

  // Demo Balance adjustment
  const [demoNewBalance, setDemoNewBalance] = useState('');
  const [demoReason, setDemoReason] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const selectedUser = users.find((u) => Number(u.id) === selectedUserId) || users[0];

  useEffect(() => {
    if (!selectedUser) return;
    const perms = (selectedUser.permissions as AccountPermissions | undefined) || {
      canTrade: true,
      canDeposit: true,
      canWithdraw: true,
    };
    setCtlUnlocked(Number(selectedUser.real_unlocked || 0) === 1);
    setCtlCanWithdraw(perms.canWithdraw);
    setCtlCanDeposit(perms.canDeposit);
    setDemoNewBalance(String(selectedUser.demo_balance || 0));
  }, [
    selectedUser?.id,
    selectedUser?.real_unlocked,
    selectedUser?.demo_balance,
    selectedUser?.account_permissions_json,
  ]);

  const realTotal = Number(selectedUser?.real_balance || 0);
  const realReserved = Number(selectedUser?.real_locked_balance || 0);
  const realAvailable = Math.max(0, Number((realTotal - realReserved).toFixed(2)));
  const selectedPerms = (selectedUser?.permissions as AccountPermissions | undefined) || {
    canTrade: true,
    canDeposit: true,
    canWithdraw: true,
  };

  const handleAdminCredit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedUser) return;
    setMsg(null);
    setErr(null);
    setSubmitting(true);
    try {
      const res = await api.admin.creditRealWallet({
        userId: Number(selectedUser.id),
        amount: Number(creditAmount),
        creditType: 'ADMIN_CREDIT',
        reason: creditReason.trim(),
      });
      const credit = res.credit as {
        username: string;
        amount: number;
        totalBalance: number;
        availableBalance: number;
      };
      setMsg(
        `Added ${formatBDT(credit.amount, true)} Admin Credit to ${credit.username}'s Real Wallet. Total: ${formatBDT(
          credit.totalBalance,
          true
        )} · Available Withdrawal: ${formatBDT(credit.availableBalance, true)}.`
      );
      setCreditAmount('');
      setCreditReason('');
      onRefresh();
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : 'Admin Credit failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAdminDebit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedUser) return;
    setMsg(null);
    setErr(null);
    setSubmitting(true);
    try {
      const res = await api.admin.debitRealWallet({
        userId: Number(selectedUser.id),
        amount: Number(debitAmount),
        reason: debitReason.trim(),
      });
      const debit = res.debit as {
        username: string;
        amount: number;
        totalBalance: number;
        availableBalance: number;
      };
      setMsg(
        `Debited ${formatBDT(debit.amount, true)} from ${debit.username}'s Real Wallet. Total: ${formatBDT(
          debit.totalBalance,
          true
        )} · Available: ${formatBDT(debit.availableBalance, true)}.`
      );
      setDebitAmount('');
      setDebitReason('');
      onRefresh();
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : 'Admin Debit failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveControls = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedUser) return;
    setMsg(null);
    setErr(null);
    setSubmitting(true);
    try {
      await api.admin.updateWalletControls(Number(selectedUser.id), {
        isUnlocked: ctlUnlocked,
        canWithdraw: ctlCanWithdraw,
        canDeposit: ctlCanDeposit,
        reason: ctlReason.trim(),
      });
      setMsg(
        `Updated Real Wallet controls for ${String(selectedUser.username)}: ${
          ctlUnlocked ? 'UNLOCKED' : 'LOCKED'
        }, Withdrawals=${ctlCanWithdraw ? 'Enabled' : 'Disabled'}, Deposits=${
          ctlCanDeposit ? 'Enabled' : 'Disabled'
        }.`
      );
      setCtlReason('');
      onRefresh();
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : 'Failed to update wallet controls.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAdjustDemo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedUser) return;
    setMsg(null);
    setErr(null);
    setSubmitting(true);
    try {
      const res = await api.admin.adjustBalance({
        userId: Number(selectedUser.id),
        walletType: 'DEMO',
        newBalance: Number(demoNewBalance),
        reason: demoReason.trim(),
      });
      const adj = res.adjustment as {
        username: string;
        previousBalance: number;
        newBalance: number;
      };
      setMsg(
        `Updated ${adj.username}'s DEMO balance from ${formatBDT(
          adj.previousBalance,
          true
        )} to ${formatBDT(adj.newBalance, true)}.`
      );
      setDemoReason('');
      onRefresh();
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : 'Demo balance adjustment failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-display font-bold text-slate-100">
            Wallet Management (Real &amp; Demo Wallets)
          </h2>
          <p className="text-xs text-slate-400">
            Unlock Real Wallets, add withdrawable Admin Credit, debit Real balances, manage Demo funds, and inspect the immutable Real Wallet ledger.
          </p>
        </div>
        <div className="flex gap-2">
          <input
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              onSearch(e.target.value);
            }}
            placeholder="Search User ID (TXBD-...), username, email..."
            className="bg-[#0A0E17] border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100 outline-none w-72"
          />
        </div>
      </div>

      {!isSuperAdmin && (
        <div className="p-3 rounded-lg bg-amber-950/35 border border-amber-700/50 text-xs text-amber-200 flex items-center gap-2">
          <ShieldAlert className="w-4 h-4 shrink-0 text-amber-400" />
          <span>
            Super Admin authorization required: Real Wallet credits, debits, and lock/permission controls can only be submitted by the verified <strong>SUPER_ADMIN</strong>.
          </span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* User Selection Table */}
        <div className="lg:col-span-7 bg-[#111827] border border-slate-800/80 rounded-lg overflow-hidden">
          <div className="overflow-x-auto max-h-[420px]">
            <table className="w-full text-left text-xs">
              <thead className="text-slate-400 border-b border-slate-800/80 sticky top-0 bg-[#111827]">
                <tr>
                  <th className="py-2.5 px-3 font-medium">User / UID</th>
                  <th className="py-2.5 px-3 font-medium text-right">Demo</th>
                  <th className="py-2.5 px-3 font-medium text-right">Real Total / Avail</th>
                  <th className="py-2.5 px-3 font-medium">Wallet Controls</th>
                  <th className="py-2.5 px-3 font-medium text-right">Manage</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {users.map((u) => {
                  const isSel = Number(u.id) === Number(selectedUser?.id);
                  const uTotal = Number(u.real_balance || 0);
                  const uReserved = Number(u.real_locked_balance || 0);
                  const uAvail = Math.max(0, uTotal - uReserved);
                  const uUnlocked = Number(u.real_unlocked || 0) === 1;
                  const uPerms = (u.permissions as AccountPermissions | undefined) || {
                    canTrade: true,
                    canDeposit: true,
                    canWithdraw: true,
                  };
                  return (
                    <tr key={String(u.id)} className={isSel ? 'bg-blue-950/25' : 'hover:bg-slate-800/30'}>
                      <td className="py-2.5 px-3">
                        <div className="font-medium text-slate-100">{String(u.username)}</div>
                        <div className="text-[11px] font-mono text-slate-400">
                          {String(u.account_uid || `#${u.id}`)} · {String(u.status || 'ACTIVE')}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-blue-300">
                        {formatBDT(Number(u.demo_balance || 0), true)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        <div className="text-slate-100">{formatBDT(uTotal, true)}</div>
                        <div className="text-[11px] text-emerald-400">
                          Avail: {formatBDT(uAvail, true)}
                          {uReserved > 0 ? ` · Res: ${formatBDT(uReserved, true)}` : ''}
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        <div
                          className={`inline-flex items-center gap-1 text-[11px] font-semibold ${
                            uUnlocked ? 'text-emerald-400' : 'text-amber-300'
                          }`}
                        >
                          {uUnlocked ? (
                            <>
                              <ShieldCheck className="w-3 h-3" />
                              <span>Unlocked</span>
                            </>
                          ) : (
                            <>
                              <Lock className="w-3 h-3" />
                              <span>Locked</span>
                            </>
                          )}
                        </div>
                        <div className="text-[10px] font-mono text-slate-400 mt-0.5">
                          W:{uPerms.canWithdraw ? 'ON' : 'OFF'} · D:{uPerms.canDeposit ? 'ON' : 'OFF'}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedUserId(Number(u.id));
                            setMsg(null);
                            setErr(null);
                          }}
                          className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
                        >
                          Select
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Selected User Wallet Management Workspace */}
        <div className="lg:col-span-5 bg-[#111827] border border-slate-800/80 rounded-lg p-5 space-y-4">
          <div className="border-b border-slate-800/80 pb-3 space-y-2">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-[11px] text-slate-400">Selected Trader Account</div>
                <div className="text-base font-display font-bold text-slate-100">
                  {selectedUser
                    ? `${String(selectedUser.username)} (${String(selectedUser.account_uid || `#${selectedUser.id}`)})`
                    : 'No user selected'}
                </div>
              </div>
              {selectedUser && (
                <span
                  className={`px-2 py-0.5 rounded text-[11px] font-semibold border ${
                    Number(selectedUser.real_unlocked || 0) === 1
                      ? 'bg-emerald-950/50 border-emerald-700/60 text-emerald-300'
                      : 'bg-amber-950/50 border-amber-700/60 text-amber-300'
                  }`}
                >
                  {Number(selectedUser.real_unlocked || 0) === 1 ? 'Real Unlocked' : 'Real Locked'}
                </span>
              )}
            </div>

            {selectedUser && (
              <div className="grid grid-cols-2 gap-2 text-xs font-mono">
                <div className="p-2 rounded bg-[#0A0E17] border border-slate-800">
                  <div className="text-[10px] text-slate-500">Total Real Balance</div>
                  <div className="text-slate-100 font-bold">{formatBDT(realTotal, true)}</div>
                </div>
                <div className="p-2 rounded bg-[#0A0E17] border border-slate-800">
                  <div className="text-[10px] text-slate-500">Available Withdrawal</div>
                  <div className="text-emerald-400 font-bold">{formatBDT(realAvailable, true)}</div>
                </div>
                <div className="p-2 rounded bg-[#0A0E17] border border-slate-800">
                  <div className="text-[10px] text-slate-500">Reserved Withdrawal</div>
                  <div className="text-amber-300 font-bold">{formatBDT(realReserved, true)}</div>
                </div>
                <div className="p-2 rounded bg-[#0A0E17] border border-slate-800">
                  <div className="text-[10px] text-slate-500">Demo Balance (Isolated)</div>
                  <div className="text-blue-300 font-bold">
                    {formatBDT(Number(selectedUser.demo_balance || 0), true)}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* 4 Wallet Management Action Tabs */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
            {(
              [
                { key: 'CREDIT_REAL', label: 'Add Real' },
                { key: 'DEBIT_REAL', label: 'Debit Real' },
                { key: 'CONTROLS', label: 'Lock / Perms' },
                { key: 'DEMO', label: 'Demo Bal' },
              ] as const
            ).map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={() => {
                  setActionTab(t.key);
                  setErr(null);
                }}
                className={`py-1.5 px-2 text-[11px] font-medium rounded border transition-colors ${
                  actionTab === t.key
                    ? 'bg-blue-600/20 border-blue-500 text-blue-200'
                    : 'bg-[#0A0E17] border-slate-800 text-slate-400 hover:text-slate-200'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {err && (
            <div className="p-2.5 rounded-lg bg-rose-950/50 border border-rose-800/60 text-xs text-rose-200">
              {err}
            </div>
          )}
          {msg && (
            <div className="p-2.5 rounded-lg bg-emerald-950/40 border border-emerald-800/60 text-xs text-emerald-200">
              {msg}
            </div>
          )}

          {actionTab === 'CREDIT_REAL' && (
            <form onSubmit={handleAdminCredit} className="space-y-3">
              <div className="p-2.5 rounded bg-[#0A0E17] border border-slate-800 text-[11px] text-slate-300">
                Credit Type: <strong className="font-mono text-emerald-400">Admin Credit (ADMIN_CREDIT)</strong> — immediately increases Total &amp; Available Withdrawal Balance without requiring a deposit request.
              </div>
              <div>
                <label className="block text-xs text-slate-300 mb-1">Amount to Add (BDT ৳)</label>
                <input
                  type="number"
                  min="1"
                  step="0.01"
                  value={creditAmount}
                  onChange={(e) => setCreditAmount(e.target.value)}
                  placeholder="e.g. 5000"
                  required
                  className="w-full bg-[#0A0E17] border border-slate-700 rounded-lg px-3 py-2 text-sm font-mono tabular-nums text-slate-100 outline-none focus:border-blue-500"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-300 mb-1">
                  Mandatory Description / Reason
                </label>
                <input
                  type="text"
                  value={creditReason}
                  onChange={(e) => setCreditReason(e.target.value)}
                  placeholder="e.g. Owner capital allocation / Verified off-chain settlement"
                  required
                  minLength={3}
                  className="w-full bg-[#0A0E17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-100 outline-none focus:border-blue-500"
                />
              </div>
              <button
                type="submit"
                disabled={!selectedUser || !isSuperAdmin || submitting}
                className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 text-white text-xs font-semibold"
              >
                <PlusCircle className="w-3.5 h-3.5" />
                <span>{submitting ? 'Crediting...' : 'Confirm Admin Credit'}</span>
              </button>
            </form>
          )}

          {actionTab === 'DEBIT_REAL' && (
            <form onSubmit={handleAdminDebit} className="space-y-3">
              <div className="p-2.5 rounded bg-[#0A0E17] border border-slate-800 text-[11px] text-slate-300">
                Max debitable Available Balance:{' '}
                <strong className="font-mono text-slate-100">{formatBDT(realAvailable, true)}</strong>{' '}
                (reserved withdrawal funds cannot be debited).
              </div>
              <div>
                <label className="block text-xs text-slate-300 mb-1">Amount to Debit (BDT ৳)</label>
                <input
                  type="number"
                  min="1"
                  step="0.01"
                  max={realAvailable || undefined}
                  value={debitAmount}
                  onChange={(e) => setDebitAmount(e.target.value)}
                  placeholder="e.g. 500"
                  required
                  className="w-full bg-[#0A0E17] border border-slate-700 rounded-lg px-3 py-2 text-sm font-mono tabular-nums text-slate-100 outline-none focus:border-blue-500"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-300 mb-1">
                  Mandatory Reason (Audit Log)
                </label>
                <input
                  type="text"
                  value={debitReason}
                  onChange={(e) => setDebitReason(e.target.value)}
                  placeholder="e.g. Manual adjustment / Reversal"
                  required
                  minLength={3}
                  className="w-full bg-[#0A0E17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-100 outline-none focus:border-blue-500"
                />
              </div>
              <button
                type="submit"
                disabled={!selectedUser || !isSuperAdmin || submitting}
                className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-45 text-white text-xs font-semibold"
              >
                <MinusCircle className="w-3.5 h-3.5" />
                <span>{submitting ? 'Debiting...' : 'Confirm Real Wallet Debit'}</span>
              </button>
            </form>
          )}

          {actionTab === 'CONTROLS' && (
            <form onSubmit={handleSaveControls} className="space-y-3">
              <div className="space-y-2 p-3 rounded-lg bg-[#0A0E17] border border-slate-800 text-xs">
                <label className="flex items-center justify-between gap-2 text-slate-200 cursor-pointer">
                  <span>Unlock Real Wallet (Withdrawals &amp; Verified Balances)</span>
                  <input
                    type="checkbox"
                    checked={ctlUnlocked}
                    onChange={(e) => setCtlUnlocked(e.target.checked)}
                  />
                </label>
                <label className="flex items-center justify-between gap-2 text-slate-200 cursor-pointer">
                  <span>Enable Withdrawals</span>
                  <input
                    type="checkbox"
                    checked={ctlCanWithdraw}
                    onChange={(e) => setCtlCanWithdraw(e.target.checked)}
                  />
                </label>
                <label className="flex items-center justify-between gap-2 text-slate-200 cursor-pointer">
                  <span>Enable Deposit Requests</span>
                  <input
                    type="checkbox"
                    checked={ctlCanDeposit}
                    onChange={(e) => setCtlCanDeposit(e.target.checked)}
                  />
                </label>
                <div className="text-[10.5px] text-slate-500 pt-1 border-t border-slate-800/80">
                  Current: {selectedPerms.canWithdraw ? 'Withdrawals Enabled' : 'Withdrawals Disabled'} ·{' '}
                  {selectedPerms.canDeposit ? 'Deposits Enabled' : 'Deposits Disabled'}
                </div>
              </div>
              <div>
                <label className="block text-xs text-slate-300 mb-1">
                  Control Update Reason (mandatory)
                </label>
                <input
                  type="text"
                  value={ctlReason}
                  onChange={(e) => setCtlReason(e.target.value)}
                  placeholder="e.g. Owner authorized Real Wallet unlock & withdrawal access"
                  required
                  minLength={3}
                  className="w-full bg-[#0A0E17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-100 outline-none focus:border-blue-500"
                />
              </div>
              <button
                type="submit"
                disabled={!selectedUser || !isSuperAdmin || submitting}
                className="w-full py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-45 text-white text-xs font-semibold"
              >
                {submitting ? 'Saving Controls...' : 'Save Wallet Controls'}
              </button>
            </form>
          )}

          {actionTab === 'DEMO' && (
            <form onSubmit={handleAdjustDemo} className="space-y-3">
              <div className="p-2.5 rounded bg-[#0A0E17] border border-slate-800 text-[11px] text-slate-300">
                Demo Wallet is strictly isolated virtual funds and never affects Real Wallet balances or withdrawals.
              </div>
              <div>
                <label className="block text-xs text-slate-300 mb-1">New Demo Balance (BDT ৳)</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={demoNewBalance}
                  onChange={(e) => setDemoNewBalance(e.target.value)}
                  required
                  className="w-full bg-[#0A0E17] border border-slate-700 rounded-lg px-3 py-2 text-sm font-mono tabular-nums text-slate-100 outline-none focus:border-blue-500"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-300 mb-1">Adjustment Reason</label>
                <input
                  type="text"
                  value={demoReason}
                  onChange={(e) => setDemoReason(e.target.value)}
                  placeholder="e.g. Reset demo virtual trading balance"
                  required
                  minLength={3}
                  className="w-full bg-[#0A0E17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-100 outline-none focus:border-blue-500"
                />
              </div>
              <button
                type="submit"
                disabled={!selectedUser || submitting}
                className="w-full py-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-45 text-white text-xs font-semibold"
              >
                {submitting ? 'Updating Demo...' : 'Save Demo Balance'}
              </button>
            </form>
          )}
        </div>
      </div>

      {/* Immutable Ledgers */}
      <div className="bg-[#111827] border border-slate-800/80 rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-display font-semibold text-slate-100">
            Immutable Financial Ledger &amp; Audit History
          </span>
          <div className="flex items-center gap-1 p-1 bg-[#0A0E17] border border-slate-800 rounded-lg">
            <button
              type="button"
              onClick={() => setHistoryTab('REAL_LEDGER')}
              className={`px-2.5 py-1 text-[11px] rounded ${
                historyTab === 'REAL_LEDGER' ? 'bg-slate-800 text-slate-100' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Real Wallet Ledger ({ledger.length})
            </button>
            <button
              type="button"
              onClick={() => setHistoryTab('ADJUSTMENTS')}
              className={`px-2.5 py-1 text-[11px] rounded ${
                historyTab === 'ADJUSTMENTS' ? 'bg-slate-800 text-slate-100' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Balance Adjustments ({adjustments.length})
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          {historyTab === 'REAL_LEDGER' ? (
            ledger.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                No Real Wallet ledger entries recorded yet.
              </div>
            ) : (
              <table className="w-full text-left text-xs">
                <thead className="text-slate-400 border-b border-slate-800/80">
                  <tr>
                    <th className="py-2.5 px-3 font-medium">Timestamp</th>
                    <th className="py-2.5 px-3 font-medium">User</th>
                    <th className="py-2.5 px-3 font-medium">Entry Type</th>
                    <th className="py-2.5 px-3 font-medium text-right">Amount</th>
                    <th className="py-2.5 px-3 font-medium text-right">Total (Before → After)</th>
                    <th className="py-2.5 px-3 font-medium text-right">Available (Before → After)</th>
                    <th className="py-2.5 px-3 font-medium">Admin</th>
                    <th className="py-2.5 px-3 font-medium">Description</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {ledger.map((entry) => (
                    <tr key={entry.id}>
                      <td className="py-2 px-3 font-mono text-slate-400 whitespace-nowrap">
                        {entry.created_at}
                      </td>
                      <td className="py-2 px-3 text-slate-200">
                        <div>{entry.username || `#${entry.user_id}`}</div>
                        {entry.account_uid && (
                          <div className="text-[10px] font-mono text-slate-500">{entry.account_uid}</div>
                        )}
                      </td>
                      <td className="py-2 px-3">
                        <span
                          className={`inline-block px-2 py-0.5 rounded text-[10.5px] font-mono font-semibold border ${
                            entry.entry_type === 'ADMIN_CREDIT'
                              ? 'bg-emerald-950/50 border-emerald-700/60 text-emerald-300'
                              : entry.entry_type === 'VERIFIED_DEPOSIT'
                              ? 'bg-blue-950/50 border-blue-700/60 text-blue-300'
                              : entry.entry_type === 'WITHDRAWAL_PAID' || entry.entry_type === 'ADMIN_DEBIT'
                              ? 'bg-rose-950/50 border-rose-700/60 text-rose-300'
                              : 'bg-amber-950/40 border-amber-700/60 text-amber-300'
                          }`}
                        >
                          {entry.entry_type}
                        </span>
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-100 font-semibold">
                        {formatBDT(entry.amount, true)}
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-300">
                        {formatBDT(entry.total_before, true)} → {formatBDT(entry.total_after, true)}
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums text-emerald-300">
                        {formatBDT(entry.available_before, true)} → {formatBDT(entry.available_after, true)}
                      </td>
                      <td className="py-2 px-3 font-mono text-slate-400">
                        {entry.admin_username || 'SYSTEM'}
                      </td>
                      <td className="py-2 px-3 text-slate-300">{entry.description}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )
          ) : (
            <table className="w-full text-left text-xs">
              <thead className="text-slate-400 border-b border-slate-800/80">
                <tr>
                  <th className="py-2.5 px-3 font-medium">Timestamp</th>
                  <th className="py-2.5 px-3 font-medium">User</th>
                  <th className="py-2.5 px-3 font-medium">Wallet / Type</th>
                  <th className="py-2.5 px-3 font-medium text-right">Previous</th>
                  <th className="py-2.5 px-3 font-medium text-right">New</th>
                  <th className="py-2.5 px-3 font-medium text-right">Delta</th>
                  <th className="py-2.5 px-3 font-medium">Admin</th>
                  <th className="py-2.5 px-3 font-medium">Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {adjustments.map((adj) => (
                  <tr key={adj.id}>
                    <td className="py-2 px-3 font-mono text-slate-400">{adj.created_at}</td>
                    <td className="py-2 px-3 text-slate-200">{adj.username}</td>
                    <td className="py-2 px-3 text-slate-300">
                      {adj.wallet_type}
                      {adj.adjustment_type ? ` · ${adj.adjustment_type}` : ''}
                    </td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-400">
                      {formatBDT(adj.previous_balance, true)}
                    </td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-100">
                      {formatBDT(adj.new_balance, true)}
                    </td>
                    <td
                      className={`py-2 px-3 text-right font-mono tabular-nums ${
                        adj.adjustment_amount >= 0 ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {adj.adjustment_amount >= 0 ? '+' : ''}
                      {formatBDT(adj.adjustment_amount, true)}
                    </td>
                    <td className="py-2 px-3 font-mono text-slate-300">{adj.admin_username}</td>
                    <td className="py-2 px-3 text-slate-300">{adj.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
};

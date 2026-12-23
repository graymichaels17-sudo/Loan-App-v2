import React, { useEffect, useState } from 'react';
import { Plus, Edit2, Key } from 'lucide-react';
import { apiFetch, PermissionMatrix } from '../lib/api';
import { DataTable, inputCls, labelCls, Modal, StatusBadge } from '../components/ui/Common';

export function UsersView({ onToast }: { onToast: (t: 'success' | 'error', m: string) => void }) {
  const [users, setUsers] = useState<any[]>([]);
  const [modules, setModules] = useState<string[]>([]);
  const [actions, setActions] = useState<string[]>([]);
  const [roles, setRoles] = useState<string[]>([]);

  const [modalOpen, setModalOpen] = useState(false);
  const [editUser, setEditUser] = useState<any | null>(null);
  const [username, setUsername] = useState('');
  const [fullName, setFullName] = useState('');
  const [role, setRole] = useState('loan_officer');
  const [password, setPassword] = useState('');
  const [active, setActive] = useState(true);
  const [perms, setPerms] = useState<PermissionMatrix>({});

  const load = async () => {
    try {
      const res = await apiFetch<{
        users: any[];
        modules: string[];
        actions: string[];
        roles: string[];
      }>('/api/users');
      setUsers(res.users);
      setModules(res.modules);
      setActions(res.actions);
      setRoles(res.roles);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to load users.');
    }
  };

  useEffect(() => {
    load();
  }, []);

  const defaultMatrix = (r: string): PermissionMatrix => {
    const m: PermissionMatrix = {};
    for (const mod of modules) {
      m[mod] = {};
      for (const act of actions) {
        if (r === 'admin') {
          m[mod][act] = true;
        } else if (r === 'viewer') {
          m[mod][act] = act === 'view' && mod !== 'Audit';
        } else if (r === 'manager') {
          m[mod][act] = mod === 'Payroll' ? act !== 'delete' : true;
        } else if (r === 'teller') {
          m[mod][act] =
            (['Clients', 'Savings', 'Loans'].includes(mod) && (act === 'view' || act === 'edit')) ||
            (mod === 'Treasury' && act === 'view');
        } else {
          // loan_officer
          m[mod][act] =
            (['Clients', 'Loans', 'Rollovers', 'Collateral'].includes(mod) &&
              act !== 'delete' &&
              act !== 'approve') ||
            (mod === 'Reports' && act === 'view');
        }
      }
    }
    return m;
  };

  const openNew = () => {
    const initialRole = roles.includes('loan_officer') ? 'loan_officer' : roles[0] || 'viewer';
    setEditUser(null);
    setUsername('');
    setFullName('');
    setRole(initialRole);
    setPassword('');
    setActive(true);
    setPerms(defaultMatrix(initialRole));
    setModalOpen(true);
  };

  const openEdit = (u: any) => {
    setEditUser(u);
    setUsername(u.username);
    setFullName(u.full_name);
    setRole(u.role);
    setPassword('');
    setActive(Boolean(u.active));
    setPerms(u.permissions || defaultMatrix(u.role));
    setModalOpen(true);
  };

  const togglePerm = (mod: string, act: string) => {
    setPerms((prev) => ({
      ...prev,
      [mod]: { ...(prev[mod] || {}), [act]: !prev[mod]?.[act] },
    }));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (editUser) {
        await apiFetch(`/api/users/${editUser.id}`, {
          method: 'PUT',
          json: {
            full_name: fullName,
            role,
            active,
            password: password || undefined,
            permissions: perms,
          },
        });
        onToast('success', `User '${editUser.username}' updated.`);
      } else {
        await apiFetch('/api/users', {
          method: 'POST',
          json: {
            username,
            full_name: fullName,
            role,
            password,
            permissions: perms,
          },
        });
        onToast('success', `User '${username}' created.`);
      }
      setModalOpen(false);
      load();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to save user.');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">Users &amp; Permissions</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Manage staff accounts, roles, password resets &amp; granular module access
          </p>
        </div>
        <button
          onClick={openNew}
          className="flex items-center gap-1.5 px-3.5 py-2 text-sm font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white"
        >
          <Plus className="w-4 h-4" /> New User
        </button>
      </div>

      <DataTable<any>
        rowKey={(r) => r.id}
        rows={users}
        columns={[
          {
            key: 'username',
            label: 'Username',
            render: (r) => <span className="font-semibold text-slate-900 dark:text-white">{r.username}</span>,
          },
          { key: 'full_name', label: 'Full Name' },
          {
            key: 'role',
            label: 'Role',
            render: (r) => (
              <span className="uppercase text-xs font-semibold text-blue-600 dark:text-blue-400">
                {String(r.role).replace('_', ' ')}
              </span>
            ),
          },
          {
            key: 'active',
            label: 'Status',
            render: (r) => <StatusBadge status={r.active ? 'Active' : 'Inactive'} />,
          },
          {
            key: 'last_login',
            label: 'Last Login',
            render: (r) => (
              <span className="font-mono tabular-nums text-xs">
                {r.last_login ? r.last_login.slice(0, 16).replace('T', ' ') : 'Never'}
              </span>
            ),
          },
        ]}
        renderActions={(u) => (
          <button
            onClick={() => openEdit(u)}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700"
          >
            <Edit2 className="w-3.5 h-3.5" /> Edit / Permissions
          </button>
        )}
      />

      <Modal
        open={modalOpen}
        title={editUser ? `Edit User: ${editUser.username}` : 'Create New User'}
        onClose={() => setModalOpen(false)}
        widthClass="max-w-2xl"
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {!editUser && (
              <div>
                <label className={labelCls}>Username *</label>
                <input
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  className={inputCls}
                />
              </div>
            )}
            <div>
              <label className={labelCls}>Full Name *</label>
              <input
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className={inputCls}
              />
            </div>
            <div>
              <label className={labelCls}>Role</label>
              <select
                value={role}
                onChange={(e) => {
                  const r = e.target.value;
                  setRole(r);
                  if (!editUser) setPerms(defaultMatrix(r));
                }}
                className={inputCls}
              >
                {roles.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelCls}>
                <Key className="w-3 h-3 inline mr-1" />
                {editUser ? 'Reset Password (leave blank to keep)' : 'Password * (min 8 chars, upper/lower/number)'}
              </label>
              <input
                type="password"
                required={!editUser}
                minLength={password ? 8 : undefined}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className={inputCls}
              />
            </div>
          </div>

          {editUser && (
            <label className="inline-flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={active}
                onChange={(e) => setActive(e.target.checked)}
              />
              Account Active
            </label>
          )}

          <div>
            <div className="text-xs font-bold text-blue-600 dark:text-blue-400 uppercase mb-2">
              Module Permissions Matrix {role === 'admin' && '(Admins automatically have full access)'}
            </div>
            <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden max-h-72 overflow-y-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300 text-xs uppercase border-b border-slate-200 dark:border-slate-800 sticky top-0">
                  <tr>
                    <th className="px-3 py-2 text-left">Module</th>
                    {actions.map((a) => (
                      <th key={a} className="px-3 py-2 text-center">
                        {a}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {modules.map((mod) => (
                    <tr key={mod} className="bg-white dark:bg-slate-950">
                      <td className="px-3 py-2 font-medium text-slate-900 dark:text-white">{mod}</td>
                      {actions.map((act) => (
                        <td key={act} className="px-3 py-2 text-center">
                          <input
                            type="checkbox"
                            disabled={role === 'admin'}
                            checked={role === 'admin' ? true : Boolean(perms[mod]?.[act])}
                            onChange={() => togglePerm(mod, act)}
                          />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="px-4 py-2 text-sm rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-5 py-2 text-sm font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white"
            >
              Save User
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

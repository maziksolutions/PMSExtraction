import React, { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import {
  UserPlus,
  Pencil,
  UserX,
  KeyRound,
  Ship,
  Eye,
  EyeOff,
  X,
  Loader2,
  AlertCircle,
  CheckCircle2,
  Clock,
} from 'lucide-react'
import apiClient from '@/api/client'
import { useAuthStore } from '@/store/authStore'
import { UserRole } from '@/types'
import type { User, UserCreate, PaginatedList } from '@/types'

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const roleLabels: Record<UserRole, string> = {
  [UserRole.SuperAdmin]: 'Super Admin',
  [UserRole.VesselAdmin]: 'Vessel Admin',
  [UserRole.QCReviewer]: 'QC Reviewer',
  [UserRole.Viewer]: 'Viewer',
  [UserRole.ApiIntegration]: 'API Integration',
}

const roleBadgeClasses: Record<UserRole, string> = {
  [UserRole.SuperAdmin]: 'bg-violet-700 text-violet-200',
  [UserRole.VesselAdmin]: 'bg-sky-700 text-sky-200',
  [UserRole.QCReviewer]: 'bg-amber-700 text-amber-200',
  [UserRole.Viewer]: 'bg-slate-700 text-slate-300',
  [UserRole.ApiIntegration]: 'bg-emerald-800 text-emerald-200',
}

// ---------------------------------------------------------------------------
// Add User form schema
// ---------------------------------------------------------------------------

const addUserSchema = z.object({
  full_name: z.string().min(1, 'Full name is required'),
  email: z.string().email('Invalid email address'),
  password: z
    .string()
    .min(8, 'Minimum 8 characters')
    .regex(/[A-Z]/, 'Must contain an uppercase letter')
    .regex(/\d/, 'Must contain a digit'),
  role: z.nativeEnum(UserRole),
})

type AddUserFormData = z.infer<typeof addUserSchema>

// ---------------------------------------------------------------------------
// AddUserModal
// ---------------------------------------------------------------------------

interface AddUserModalProps {
  onClose: () => void
  tenantId: string
}

const AddUserModal: React.FC<AddUserModalProps> = ({ onClose, tenantId }) => {
  const queryClient = useQueryClient()
  const [serverError, setServerError] = useState<string | null>(null)
  const [showPassword, setShowPassword] = useState(false)

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<AddUserFormData>({
    resolver: zodResolver(addUserSchema),
    defaultValues: { role: UserRole.Viewer },
  })

  const createMutation = useMutation({
    mutationFn: async (data: UserCreate) => {
      const response = await apiClient.post<User>('/users', data)
      return response.data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['users'] })
      onClose()
    },
    onError: (err: Error) => {
      setServerError(err.message)
    },
  })

  const onSubmit = (data: AddUserFormData) => {
    setServerError(null)
    createMutation.mutate({ ...data, tenant_id: tenantId })
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={onClose} />
      <div className="relative w-full max-w-lg rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 px-6 py-4">
          <h2 className="font-semibold text-slate-100">Add New User</h2>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4 px-6 py-5">
          {serverError && (
            <div className="flex items-start gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
              <p className="text-sm text-red-300">{serverError}</p>
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            {/* Full name */}
            <div className="sm:col-span-2">
              <label className="mb-1.5 block text-sm font-medium text-slate-300">Full Name</label>
              <input
                {...register('full_name')}
                placeholder="Jane Smith"
                className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2.5 text-sm text-slate-100 placeholder-slate-500 outline-none focus:border-sky-500"
              />
              {errors.full_name && (
                <p className="mt-1 text-xs text-red-400">{errors.full_name.message}</p>
              )}
            </div>

            {/* Email */}
            <div>
              <label className="mb-1.5 block text-sm font-medium text-slate-300">Email</label>
              <input
                {...register('email')}
                type="email"
                placeholder="jane@example.com"
                className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2.5 text-sm text-slate-100 placeholder-slate-500 outline-none focus:border-sky-500"
              />
              {errors.email && (
                <p className="mt-1 text-xs text-red-400">{errors.email.message}</p>
              )}
            </div>

            {/* Role */}
            <div>
              <label className="mb-1.5 block text-sm font-medium text-slate-300">Role</label>
              <select
                {...register('role')}
                className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2.5 text-sm text-slate-100 outline-none focus:border-sky-500"
              >
                {Object.values(UserRole).map((r) => (
                  <option key={r} value={r}>
                    {roleLabels[r]}
                  </option>
                ))}
              </select>
            </div>

            {/* Password */}
            <div className="sm:col-span-2">
              <label className="mb-1.5 block text-sm font-medium text-slate-300">
                Temporary Password
              </label>
              <div className="relative">
                <input
                  {...register('password')}
                  type={showPassword ? 'text' : 'password'}
                  placeholder="Min 8 chars, 1 uppercase, 1 digit"
                  className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2.5 pr-10 text-sm text-slate-100 placeholder-slate-500 outline-none focus:border-sky-500"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              {errors.password && (
                <p className="mt-1 text-xs text-red-400">{errors.password.message}</p>
              )}
            </div>
          </div>

          {/* Actions */}
          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-700 px-4 py-2 text-sm text-slate-300 hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="flex items-center gap-2 rounded-lg bg-sky-500 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-400 disabled:bg-sky-800 disabled:text-sky-400"
            >
              {isSubmitting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <UserPlus className="h-4 w-4" />
              )}
              Create User
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Reset Password Modal
// ---------------------------------------------------------------------------

const resetPasswordSchema = z.object({
  password: z
    .string()
    .min(8, 'Must be at least 8 characters')
    .regex(/[A-Z]/, 'Must contain at least one uppercase letter')
    .regex(/\d/, 'Must contain at least one digit'),
})

type ResetPasswordFormData = z.infer<typeof resetPasswordSchema>

interface ResetPasswordModalProps {
  user: User
  onClose: () => void
  onSuccess: (email: string) => void
}

const ResetPasswordModal: React.FC<ResetPasswordModalProps> = ({ user, onClose, onSuccess }) => {
  const [serverError, setServerError] = useState<string | null>(null)
  const [showPassword, setShowPassword] = useState(false)

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<ResetPasswordFormData>({
    resolver: zodResolver(resetPasswordSchema),
  })

  const resetMutation = useMutation({
    mutationFn: async (password: string) => {
      await apiClient.put(`/users/${user.id}`, { password })
    },
    onSuccess: () => {
      onSuccess(user.email)
      onClose()
    },
    onError: (err: Error) => {
      setServerError(err.message)
    },
  })

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
      <div className="w-full max-w-md rounded-xl border border-slate-700 bg-slate-900 p-6 shadow-2xl">
        <div className="mb-5 flex items-center justify-between">
          <div>
            <h2 className="text-lg font-semibold text-slate-100">Reset Password</h2>
            <p className="mt-0.5 text-xs text-slate-400">{user.full_name} ({user.email})</p>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {serverError && (
          <div className="mb-4 flex items-center gap-2 rounded-lg border border-red-700/50 bg-red-900/20 px-3 py-2.5 text-xs text-red-400">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{serverError}</span>
          </div>
        )}

        <form
          onSubmit={handleSubmit((data) => {
            setServerError(null)
            resetMutation.mutate(data.password)
          })}
          className="space-y-4"
        >
          <div>
            <label className="mb-1.5 block text-sm font-medium text-slate-300">
              New Password
            </label>
            <div className="relative">
              <input
                {...register('password')}
                type={showPassword ? 'text' : 'password'}
                placeholder="Min 8 chars, 1 uppercase, 1 digit"
                className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2.5 pr-10 text-sm text-slate-100 placeholder-slate-500 outline-none focus:border-sky-500"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
            {errors.password && (
              <p className="mt-1 text-xs text-red-400">{errors.password.message}</p>
            )}
          </div>

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-700 px-4 py-2 text-sm text-slate-300 hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting || resetMutation.isPending}
              className="flex items-center gap-2 rounded-lg bg-sky-500 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-400 disabled:bg-sky-800 disabled:text-sky-400"
            >
              {resetMutation.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <KeyRound className="h-4 w-4" />
              )}
              Save Password
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Vessel Assignment Modal
// ---------------------------------------------------------------------------

interface VesselSummary {
  id: string
  name: string
  imo_number?: string | null
  vessel_type?: string | null
}

interface VesselAssignmentModalProps {
  user: User
  onClose: () => void
  onSuccess: (email: string, count: number) => void
}

const VesselAssignmentModal: React.FC<VesselAssignmentModalProps> = ({
  user,
  onClose,
  onSuccess,
}) => {
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [initialized, setInitialized] = useState(false)
  const [search, setSearch] = useState('')
  const [serverError, setServerError] = useState<string | null>(null)

  const { data: vesselsData, isLoading: loadingVessels } = useQuery({
    queryKey: ['vessels', 'all-for-assignment'],
    queryFn: async () => {
      const response = await apiClient.get<PaginatedList<VesselSummary>>(
        '/vessels?page=1&page_size=100'
      )
      return response.data
    },
  })

  const { data: assignedData, isLoading: loadingAssigned } = useQuery({
    queryKey: ['user-vessels', user.id],
    queryFn: async () => {
      const response = await apiClient.get<{ user_id: string; vessel_ids: string[] }>(
        `/users/${user.id}/vessels`
      )
      return response.data
    },
  })

  React.useEffect(() => {
    if (assignedData && !initialized) {
      setSelectedIds(new Set(assignedData.vessel_ids))
      setInitialized(true)
    }
  }, [assignedData, initialized])

  const saveMutation = useMutation({
    mutationFn: async (vesselIds: string[]) => {
      await apiClient.put(`/users/${user.id}/vessels`, { vessel_ids: vesselIds })
    },
    onSuccess: () => {
      onSuccess(user.email, selectedIds.size)
      onClose()
    },
    onError: (err: Error) => {
      setServerError(err.message)
    },
  })

  const vessels = vesselsData?.items ?? []
  const filteredVessels = vessels.filter((v) => {
    const q = search.trim().toLowerCase()
    if (!q) return true
    return (
      v.name.toLowerCase().includes(q) ||
      (v.imo_number ?? '').toLowerCase().includes(q) ||
      (v.vessel_type ?? '').toLowerCase().includes(q)
    )
  })

  const toggleVessel = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
      <div className="w-full max-w-lg rounded-xl border border-slate-700 bg-slate-900 p-6 shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h2 className="text-lg font-semibold text-slate-100">Assign Vessels</h2>
            <p className="mt-0.5 text-xs text-slate-400">
              {user.full_name} ({user.email})
            </p>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {user.role === UserRole.SuperAdmin && (
          <div className="mb-4 rounded-lg border border-violet-700/40 bg-violet-950/30 px-3 py-2 text-xs text-violet-300">
            Super Admins automatically have access to all vessels in the organisation.
          </div>
        )}

        {serverError && (
          <div className="mb-4 flex items-center gap-2 rounded-lg border border-red-700/50 bg-red-900/20 px-3 py-2.5 text-xs text-red-400">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{serverError}</span>
          </div>
        )}

        <div className="mb-3 flex items-center gap-2">
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search vessels by name or IMO..."
            className="flex-1 rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-slate-100 placeholder-slate-500 outline-none focus:border-sky-500"
          />
          <button
            type="button"
            onClick={() => setSelectedIds(new Set(vessels.map((v) => v.id)))}
            className="rounded-lg border border-slate-700 px-2.5 py-2 text-xs text-slate-300 hover:bg-slate-800"
          >
            Select All
          </button>
          <button
            type="button"
            onClick={() => setSelectedIds(new Set())}
            className="rounded-lg border border-slate-700 px-2.5 py-2 text-xs text-slate-300 hover:bg-slate-800"
          >
            Clear
          </button>
        </div>

        <div className="max-h-72 overflow-y-auto rounded-lg border border-slate-800 bg-slate-950/40 divide-y divide-slate-800/60">
          {loadingVessels || loadingAssigned ? (
            <div className="flex items-center justify-center py-10 text-xs text-slate-400 gap-2">
              <Loader2 className="h-4 w-4 animate-spin text-sky-400" />
              Loading vessels...
            </div>
          ) : filteredVessels.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-500">
              No vessels match your search.
            </div>
          ) : (
            filteredVessels.map((v) => {
              const checked = selectedIds.has(v.id)
              return (
                <label
                  key={v.id}
                  className="flex cursor-pointer items-center justify-between px-3.5 py-2.5 hover:bg-slate-800/40"
                >
                  <div className="flex items-center gap-3">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleVessel(v.id)}
                      className="h-4 w-4 rounded border-slate-600 bg-slate-800 text-sky-500 focus:ring-sky-500"
                    />
                    <div>
                      <p className="text-sm font-medium text-slate-200">{v.name}</p>
                      <p className="text-xs text-slate-500">
                        {v.imo_number ? `IMO ${v.imo_number}` : 'No IMO'}
                        {v.vessel_type ? ` • ${v.vessel_type}` : ''}
                      </p>
                    </div>
                  </div>
                </label>
              )
            })
          )}
        </div>

        <div className="mt-4 flex items-center justify-between pt-1">
          <span className="text-xs text-slate-400">
            {selectedIds.size} of {vessels.length} vessel(s) selected
          </span>
          <div className="flex gap-3">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-700 px-4 py-2 text-sm text-slate-300 hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={saveMutation.isPending || loadingVessels || loadingAssigned}
              onClick={() => {
                setServerError(null)
                saveMutation.mutate(Array.from(selectedIds))
              }}
              className="flex items-center gap-2 rounded-lg bg-sky-500 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-400 disabled:bg-sky-800 disabled:text-sky-400"
            >
              {saveMutation.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Ship className="h-4 w-4" />
              )}
              Save Access
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Users page
// ---------------------------------------------------------------------------

const Users: React.FC = () => {
  const { user: currentUser } = useAuthStore()
  const queryClient = useQueryClient()
  const [showAddModal, setShowAddModal] = useState(false)
  const [editingUser, setEditingUser] = useState<User | null>(null)
  const [resetPasswordUser, setResetPasswordUser] = useState<User | null>(null)
  const [vesselAssignUser, setVesselAssignUser] = useState<User | null>(null)
  const [statusMessage, setStatusMessage] = useState<string | null>(null)
  const [page, setPage] = useState(1)

  const { data, isLoading, isError } = useQuery({
    queryKey: ['users', page],
    queryFn: async () => {
      const response = await apiClient.get<PaginatedList<User>>(
        `/users?page=${page}&page_size=20`
      )
      return response.data
    },
  })

  const deactivateMutation = useMutation({
    mutationFn: async (userId: string) => {
      await apiClient.put(`/users/${userId}`, { is_active: false })
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['users'] })
    },
  })

  const roleUpdateMutation = useMutation({
    mutationFn: async ({ userId, role }: { userId: string; role: UserRole }) => {
      await apiClient.put(`/users/${userId}`, { role })
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['users'] })
      setEditingUser(null)
    },
  })

  const users = data?.items ?? []
  const totalPages = data?.pages ?? 1

  return (
    <div className="space-y-6">
      {/* Page header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-100">User Management</h1>
          <p className="mt-1 text-sm text-slate-400">
            Manage accounts and roles for the organisation.
          </p>
        </div>
        <button
          onClick={() => setShowAddModal(true)}
          className="flex items-center gap-2 rounded-lg bg-sky-500 px-4 py-2.5 text-sm font-semibold text-white shadow hover:bg-sky-400 active:bg-sky-600"
        >
          <UserPlus className="h-4 w-4" />
          Add User
        </button>
      </div>

      {statusMessage && (
        <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-700/50 bg-emerald-900/20 px-4 py-2.5 text-xs text-emerald-300">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{statusMessage}</span>
          </div>
          <button onClick={() => setStatusMessage(null)} className="text-emerald-400 hover:text-emerald-200">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Table */}
      <div className="rounded-xl border border-slate-800 bg-slate-900 shadow">
        {isLoading ? (
          <div className="flex items-center justify-center gap-2 py-16 text-slate-400">
            <Loader2 className="h-5 w-5 animate-spin" />
            <span className="text-sm">Loading users…</span>
          </div>
        ) : isError ? (
          <div className="flex items-center justify-center gap-2 py-16 text-red-400">
            <AlertCircle className="h-4 w-4" />
            <span className="text-sm">Failed to load users.</span>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-800">
                  {['Name', 'Email', 'Role', 'Status', 'Last Login', 'Actions'].map((h) => (
                    <th
                      key={h}
                      className="px-5 py-3 text-left text-xs font-semibold uppercase tracking-wider text-slate-500"
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {users.map((u) => (
                  <tr key={u.id} className="hover:bg-slate-800/50 transition-colors">
                    <td className="px-5 py-3 font-medium text-slate-200">{u.full_name}</td>
                    <td className="px-5 py-3 text-slate-400">{u.email}</td>
                    <td className="px-5 py-3">
                      {editingUser?.id === u.id ? (
                        <select
                          defaultValue={u.role}
                          onChange={(e) =>
                            roleUpdateMutation.mutate({
                              userId: u.id,
                              role: e.target.value as UserRole,
                            })
                          }
                          className="rounded border border-slate-700 bg-slate-800 px-2 py-1 text-xs text-slate-200 outline-none"
                        >
                          {Object.values(UserRole).map((r) => (
                            <option key={r} value={r}>
                              {roleLabels[r]}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${roleBadgeClasses[u.role as UserRole]}`}
                        >
                          {roleLabels[u.role as UserRole] ?? u.role}
                        </span>
                      )}
                    </td>
                    <td className="px-5 py-3">
                      {u.is_active ? (
                        <span className="flex items-center gap-1.5 text-emerald-400">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Active
                        </span>
                      ) : (
                        <span className="flex items-center gap-1.5 text-slate-500">
                          <X className="h-3.5 w-3.5" />
                          Inactive
                        </span>
                      )}
                    </td>
                    <td className="px-5 py-3 text-slate-500">
                      {u.last_login ? (
                        <span className="flex items-center gap-1.5">
                          <Clock className="h-3 w-3" />
                          {new Date(u.last_login).toLocaleDateString('en-GB')}
                        </span>
                      ) : (
                        <span className="text-slate-600">Never</span>
                      )}
                    </td>
                    <td className="px-5 py-3">
                      <div className="flex items-center gap-2">
                        {/* Edit role */}
                        <button
                          onClick={() =>
                            setEditingUser(editingUser?.id === u.id ? null : u)
                          }
                          className="rounded p-1.5 text-slate-400 hover:bg-slate-700 hover:text-sky-400"
                          title="Edit role"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        {/* Assign vessels */}
                        {u.role !== UserRole.SuperAdmin && (
                          <button
                            onClick={() => setVesselAssignUser(u)}
                            className="rounded p-1.5 text-slate-400 hover:bg-slate-700 hover:text-emerald-400"
                            title="Assign vessels"
                          >
                            <Ship className="h-3.5 w-3.5" />
                          </button>
                        )}
                        {/* Reset password */}
                        <button
                          onClick={() => setResetPasswordUser(u)}
                          className="rounded p-1.5 text-slate-400 hover:bg-slate-700 hover:text-amber-400"
                          title="Reset password"
                        >
                          <KeyRound className="h-3.5 w-3.5" />
                        </button>
                        {/* Deactivate — cannot deactivate yourself */}
                        {u.id !== currentUser?.id && u.is_active && (
                          <button
                            onClick={() => deactivateMutation.mutate(u.id)}
                            className="rounded p-1.5 text-slate-400 hover:bg-slate-700 hover:text-red-400"
                            title="Deactivate user"
                          >
                            <UserX className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination */}
        {totalPages > 1 && (
          <div className="flex items-center justify-between border-t border-slate-800 px-5 py-3">
            <p className="text-xs text-slate-500">
              Page {page} of {totalPages} ({data?.total ?? 0} users)
            </p>
            <div className="flex gap-2">
              <button
                disabled={page <= 1}
                onClick={() => setPage((p) => p - 1)}
                className="rounded border border-slate-700 px-3 py-1 text-xs text-slate-300 hover:bg-slate-800 disabled:opacity-40"
              >
                Previous
              </button>
              <button
                disabled={page >= totalPages}
                onClick={() => setPage((p) => p + 1)}
                className="rounded border border-slate-700 px-3 py-1 text-xs text-slate-300 hover:bg-slate-800 disabled:opacity-40"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Add User Modal */}
      {showAddModal && currentUser && (
        <AddUserModal
          onClose={() => setShowAddModal(false)}
          tenantId={currentUser.tenant_id}
        />
      )}

      {/* Reset Password Modal */}
      {resetPasswordUser && (
        <ResetPasswordModal
          user={resetPasswordUser}
          onClose={() => setResetPasswordUser(null)}
          onSuccess={(email) => setStatusMessage(`Password updated for ${email}.`)}
        />
      )}

      {/* Vessel Assignment Modal */}
      {vesselAssignUser && (
        <VesselAssignmentModal
          user={vesselAssignUser}
          onClose={() => setVesselAssignUser(null)}
          onSuccess={(email, count) =>
            setStatusMessage(`Updated vessel access for ${email} (${count} vessel${count === 1 ? '' : 's'}).`)
          }
        />
      )}
    </div>
  )
}

export default Users

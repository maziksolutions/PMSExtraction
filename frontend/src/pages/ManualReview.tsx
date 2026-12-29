import React, { useState, useCallback, useEffect, useRef, useMemo } from 'react'
import { useParams } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import {
  AlertTriangle,
  CheckCircle,
  CheckCircle2,
  BookOpen,
  RefreshCw,
  Save,
  ScanSearch,
  Copy,
  FileText,
  Trash2,
  ChevronDown,
  ChevronRight,
  Download,
  X,
  XCircle,
  Upload,
  Zap,
  Pause,
  Play,
  Square,
  ArrowUp,
  ArrowDown,
  Activity,
  History,
  BarChart3,
  Archive,
  ExternalLink,
  Lock,
  Layers,
} from 'lucide-react'
import apiClient from '@/api/client'
import { useAuthStore } from '@/store/authStore'
import { ManualPageStatusModal } from '@/components/manuals/ManualPageStatusModal'
import { PageRefHistoryModal } from '@/components/manuals/PageRefHistoryModal'
import { ManualsStatsModal } from '@/components/manuals/ManualsStatsModal'
import { DeletedManualsModal } from '@/components/manuals/DeletedManualsModal'
import { NoExtractedRecordsModal, QueuedPageItem } from '@/components/manuals/NoExtractedRecordsModal'
import { ExtractionConfirmationModal } from '@/components/manuals/ExtractionConfirmationModal'
import { UntouchedManualsModal, UntouchedManualItem } from '@/components/manuals/UntouchedManualsModal'

// ─── Types ───────────────────────────────────────────────────────────────────

interface Manual {
  id: string
  original_filename: string
  file_size_bytes: number
  status: string
  category: string | null
  classification_confidence: number | null
  useful_for_extraction: string | null
  pages_with_components: string | null
  pages_with_jobs: string | null
  pages_with_spares: string | null
  pages_with_components_printed: string | null
  pages_with_jobs_printed: string | null
  pages_with_spares_printed: string | null
  pages_with_components_physical: string | null
  pages_with_jobs_physical: string | null
  pages_with_spares_physical: string | null
  page_explanations: string | null
  reviewer_comments: string | null
  supply_type: string | null
  target_model?: string | null
  is_duplicate: boolean
  duplicate_of_id: string | null
  duplicate_of_filename?: string | null
  duplicate_of_vessel_id?: string | null
  duplicate_of_vessel_name?: string | null
  blob_storage_key?: string | null
  sharepoint_path?: string | null
  batch_number?: number | null
  sequence_number?: number | null
}

interface Gap {
  category: string
  status: string
  message: string
}

interface PreCheckItem {
  id: string
  machinery_name: string
  status: 'found' | 'low_confidence' | 'missing'
  matched_manual?: string
  match_score?: number
  user_acknowledgement?: string
  absence_reason?: string
}

interface PreCheckResult {
  items: PreCheckItem[]
  run_at: string
}

interface ScreeningStatus {
  total: number
  done: number
  status: 'idle' | 'running' | 'paused' | 'completed' | 'failed'
  current_manual_name?: string | null
  detailed_status?: string | null
}

interface ExtractionStatus {
  total: number
  done: number
  status: 'idle' | 'running' | 'paused' | 'completed' | 'failed'
  current_manual_name?: string | null
  current_manual_pages_total?: number
  current_manual_pages_done?: number
  detailed_status?: string | null
  active_manual_ids?: string[]
  can_resume?: boolean
  resume_remaining?: number
  resume_total?: number
  resume_done?: number
  last_error?: string | null
}

// ─── Constants ───────────────────────────────────────────────────────────────

const CATEGORIES = [
  'Instruction Manual',
  'Machinery Particulars',
  'General Arrangement',
  'Pipeline Diagrams/P&ID',
  'LSA/FFA Plans',
  'Tank Capacity Plan',
  'Yard/Finished Drawings',
  'Electrical Diagrams',
  'Class Certificates/Surveys',
  'Unknown/Unclassifiable',
]

const ACK_OPTIONS = [
  { value: '', label: '— Select action —' },
  { value: 'upload_pending', label: 'Upload Pending' },
  { value: 'genuinely_absent', label: 'Genuinely Absent' },
  { value: 'not_applicable', label: 'Not Applicable' },
  { value: 'confirmed', label: 'Confirmed' },
]

// ─── Helpers ─────────────────────────────────────────────────────────────────

function ConfidenceBadge({ value }: { value: number | null }) {
  if (value === null) return <span className="text-slate-500">—</span>
  const color =
    value >= 85 ? 'bg-green-700 text-green-100' :
    value >= 60 ? 'bg-amber-700 text-amber-100' :
    'bg-red-700 text-red-100'
  return <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${color}`}>{value}%</span>
}

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function parseDownloadFilename(contentDisposition: string | undefined, fallback: string): string {
  if (!contentDisposition) return fallback
  const match = contentDisposition.match(/filename="?([^"]+)"?/)
  return match?.[1] ?? fallback
}

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = window.URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  window.URL.revokeObjectURL(url)
}

type PageReasonKind = 'components' | 'jobs' | 'spares'

interface PageExplanationEntry {
  printed_page?: number | null
  reference?: string[]
  components?: string[]
  jobs?: string[]
  spares?: string[]
}

function expandPageTokens(value: string | null | undefined): number[] {
  if (!value) return []
  let val = String(value).trim()
  if (!val) return []

  // Normalize separators: Chinese comma, semicolons, ideographic commas, slashes
  val = val.replace(/[，;；、\/]/g, ',')
  // Normalize range indicators: en-dash, em-dash, horizontal bar, tilde, fullwidth tilde, Chinese to, fullwidth hyphen
  val = val.replace(/[–—―~～至到−－﹣]/g, '-')
  // Normalize word 'to' or 'through'
  val = val.replace(/\b(?:to|through)\b/gi, '-')
  // Strip common prefixes/suffixes
  val = val.replace(/\b(?:pages?|pp?|pg)\b\.?/gi, '')
  val = val.replace(/[第页]/g, '')
  // Strip enclosing brackets/parentheses
  val = val.replace(/[\[\]\(\)\{\}]/g, '')

  const pages = new Set<number>()
  for (const token of val.split(',')) {
    const cleaned = token.trim()
    if (!cleaned) continue
    if (cleaned.includes('-')) {
      const parts = cleaned.split('-').map((p) => p.trim()).filter(Boolean)
      if (parts.length === 2) {
        const start = parseInt(parts[0], 10)
        const end = parseInt(parts[1], 10)
        if (!isNaN(start) && !isNaN(end)) {
          const from = Math.min(start, end)
          const to = Math.max(start, end)
          for (let p = from; p <= to; p++) {
            if (p > 0) pages.add(p)
          }
          continue
        }
      }
    }
    const single = parseInt(cleaned, 10)
    if (!isNaN(single) && single > 0) {
      pages.add(single)
      continue
    }
    const matched = cleaned.match(/\b\d+\b/g)
    if (matched) {
      for (const m of matched) {
        const num = parseInt(m, 10)
        if (!isNaN(num) && num > 0) pages.add(num)
      }
    }
  }
  return Array.from(pages).sort((a, b) => a - b)
}

function parsePageExplanations(raw: string | null | undefined): Record<string, PageExplanationEntry> {
  if (!raw) return {}
  try {
    const parsed = JSON.parse(raw) as Record<string, PageExplanationEntry>
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

function buildExplanationRows(
  raw: string | null | undefined,
  physicalRefs: string | null | undefined,
  kind: PageReasonKind,
) {
  const explanationMap = parsePageExplanations(raw)
  return expandPageTokens(physicalRefs)
    .map((physicalPage) => {
      const entry = explanationMap[String(physicalPage)] ?? {}
      const reasons = [
        ...(entry.reference ?? []),
        ...(entry[kind] ?? []),
      ]
      return {
        physicalPage,
        printedPage: entry.printed_page ?? null,
        reasons,
      }
    })
    .filter((row) => row.reasons.length > 0)
}

interface PageReferenceEditorProps {
  physicalValue: string | null | undefined
  onPhysicalChange: (value: string) => void
  explanationRows: Array<{ physicalPage: number; printedPage: number | null; reasons: string[] }>
  physicalPlaceholder: string
  disabled?: boolean
  lockedTooltip?: string
}

const PageReferenceEditor: React.FC<PageReferenceEditorProps> = ({
  physicalValue,
  onPhysicalChange,
  explanationRows,
  physicalPlaceholder,
  disabled = false,
  lockedTooltip,
}) => (
  <div className="min-w-[120px] space-y-1">
    <div className="relative flex items-center">
      <input
        type="text"
        value={physicalValue ?? ''}
        disabled={disabled}
        onChange={(e) => onPhysicalChange(e.target.value)}
        className={`w-full rounded border px-2 py-1 text-xs focus:outline-none transition-colors ${
          disabled
            ? 'border-amber-500/30 bg-slate-900/80 text-slate-400 cursor-not-allowed pr-6'
            : 'border-slate-700 bg-slate-800 text-slate-200 focus:border-sky-500'
        }`}
        placeholder={physicalPlaceholder || "e.g. 20-25"}
        title={disabled ? (lockedTooltip || 'Page references are locked while extraction is in progress') : undefined}
      />
      {disabled && (
        <span
          className="absolute right-1.5 text-amber-400/80 pointer-events-none"
          title={lockedTooltip || 'Locked during extraction'}
        >
          <Lock className="h-3 w-3" />
        </span>
      )}
    </div>
    {explanationRows.length > 0 && (
      <details className="rounded border border-slate-800 bg-slate-950/60 px-2 py-1.5 text-xs text-slate-300">
        <summary className="cursor-pointer select-none text-sky-400">Why selected?</summary>
        <div className="mt-2 space-y-2">
          {explanationRows.map((row) => (
            <div key={row.physicalPage} className="rounded bg-slate-900/80 px-2 py-1.5">
              <div className="font-medium text-slate-200">
                Page {row.physicalPage}
                {row.printedPage !== null ? ` (Printed ${row.printedPage})` : ''}
              </div>
              <div className="mt-1 space-y-1 text-slate-400">
                {row.reasons.map((reason, index) => (
                  <p key={`${row.physicalPage}-${index}`}>{reason}</p>
                ))}
              </div>
            </div>
          ))}
        </div>
      </details>
    )}
  </div>
)

// ─── Pre-Check Panel ─────────────────────────────────────────────────────────

const PreCheckPanel: React.FC<{ vesselId: string }> = ({ vesselId }) => {
  const [expanded, setExpanded] = useState(false)
  const [ackOverrides, setAckOverrides] = useState<Record<string, string>>({})
  const queryClient = useQueryClient()

  const { data: result, isLoading } = useQuery<PreCheckResult>({
    queryKey: ['precheck', vesselId],
    queryFn: async () => {
      const res = await apiClient.get(`/vessels/${vesselId}/precheck`)
      return res.data
    },
    enabled: !!vesselId,
  })

  const runMutation = useMutation({
    mutationFn: async () => {
      const res = await apiClient.post(`/vessels/${vesselId}/precheck/run`)
      return res.data as PreCheckResult
    },
    onSuccess: () => {
      setAckOverrides({})
      queryClient.invalidateQueries({ queryKey: ['precheck', vesselId] })
      setExpanded(true)
    },
  })

  const patchMutation = useMutation({
    mutationFn: async ({ itemId, user_acknowledgement, absence_reason }: {
      itemId: string; user_acknowledgement: string; absence_reason?: string
    }) => {
      await apiClient.patch(`/vessels/${vesselId}/precheck/${itemId}`, {
        user_acknowledgement,
        ...(absence_reason !== undefined && { absence_reason }),
      })
    },
    onSuccess: (_data, vars) => {
      setAckOverrides((prev) => ({ ...prev, [vars.itemId]: vars.user_acknowledgement }))
      queryClient.invalidateQueries({ queryKey: ['precheck', vesselId] })
    },
  })

  const items = result?.items ?? []
  const missing = items.filter((i) => i.status === 'missing')
  const found = items.filter((i) => i.status === 'found')
  const lowConf = items.filter((i) => i.status === 'low_confidence')

  const hasMissing = missing.length > 0

  return (
    <div className={`rounded-xl border ${hasMissing ? 'border-red-700 bg-red-900/10' : items.length > 0 ? 'border-emerald-700 bg-emerald-900/10' : 'border-slate-700 bg-slate-900'} overflow-hidden`}>
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3">
        <button
          onClick={() => setExpanded((e) => !e)}
          className="flex items-center gap-2 text-sm font-semibold text-slate-200 hover:text-white"
        >
          {expanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
          Instruction Manual Pre-Check
          {items.length > 0 && (
            <span className="flex items-center gap-2 ml-2">
              {found.length > 0 && (
                <span className="text-xs px-2 py-0.5 rounded-full bg-emerald-900 text-emerald-300 border border-emerald-700">
                  {found.length} found
                </span>
              )}
              {lowConf.length > 0 && (
                <span className="text-xs px-2 py-0.5 rounded-full bg-amber-900 text-amber-300 border border-amber-700">
                  {lowConf.length} low confidence
                </span>
              )}
              {missing.length > 0 && (
                <span className="text-xs px-2 py-0.5 rounded-full bg-red-900 text-red-300 border border-red-700">
                  {missing.length} missing
                </span>
              )}
            </span>
          )}
        </button>
        <button
          onClick={() => runMutation.mutate()}
          disabled={runMutation.isPending}
          className="flex items-center gap-2 rounded-lg bg-sky-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-600 disabled:opacity-50"
        >
          {runMutation.isPending ? <RefreshCw className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}
          {runMutation.isPending ? 'Running...' : 'Run Pre-Check'}
        </button>
      </div>

      {/* Results table */}
      {expanded && items.length > 0 && (
        <div className="border-t border-slate-700 overflow-x-auto">
          {result?.run_at && (
            <p className="px-4 py-2 text-xs text-slate-500">
              Last run: {new Date(result.run_at).toLocaleString()}
            </p>
          )}
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-700 bg-slate-900/50 text-slate-400 uppercase">
                <th className="px-4 py-2 text-left font-medium">Machinery</th>
                <th className="px-4 py-2 text-left font-medium">Status</th>
                <th className="px-4 py-2 text-left font-medium">Matched Manual</th>
                <th className="px-4 py-2 text-left font-medium">Score</th>
                <th className="px-4 py-2 text-left font-medium">Acknowledgement</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800">
              {items.map((item) => (
                <tr key={item.id} className={`${item.status === 'missing' ? 'bg-red-900/10' : item.status === 'low_confidence' ? 'bg-amber-900/10' : ''}`}>
                  <td className="px-4 py-2 text-slate-200 font-medium">{item.machinery_name}</td>
                  <td className="px-4 py-2">
                    {item.status === 'found' ? (
                      <span className="inline-flex items-center gap-1 text-emerald-400"><CheckCircle className="h-3 w-3" />Found</span>
                    ) : item.status === 'low_confidence' ? (
                      <span className="inline-flex items-center gap-1 text-amber-400"><AlertTriangle className="h-3 w-3" />Low Confidence</span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-red-400"><XCircle className="h-3 w-3" />Missing</span>
                    )}
                  </td>
                  <td className="px-4 py-2 text-slate-400">{item.matched_manual ?? '—'}</td>
                  <td className="px-4 py-2 text-slate-400">
                    {item.match_score != null ? `${Math.round(item.match_score * 100)}%` : '—'}
                  </td>
                  <td className="px-4 py-2">
                    {item.status === 'found' ? (
                      <span className="text-emerald-400">No action needed</span>
                    ) : (
                      <div className="space-y-1">
                        <select
                          value={ackOverrides[item.id] ?? item.user_acknowledgement ?? ''}
                          onChange={(e) => {
                            const val = e.target.value
                            setAckOverrides((p) => ({ ...p, [item.id]: val }))
                            if (val !== 'genuinely_absent') {
                              patchMutation.mutate({ itemId: item.id, user_acknowledgement: val })
                            }
                          }}
                          disabled={patchMutation.isPending}
                          className="px-2 py-1 bg-slate-700 border border-slate-600 rounded text-white text-xs focus:outline-none focus:border-sky-500 w-44"
                        >
                          {ACK_OPTIONS.map((o) => (
                            <option key={o.value} value={o.value}>{o.label}</option>
                          ))}
                        </select>
                        {(ackOverrides[item.id] ?? item.user_acknowledgement) === 'genuinely_absent' && (
                          <input
                            type="text"
                            placeholder="Reason..."
                            defaultValue={item.absence_reason ?? ''}
                            onBlur={(e) => patchMutation.mutate({
                              itemId: item.id,
                              user_acknowledgement: 'genuinely_absent',
                              absence_reason: e.target.value,
                            })}
                            className="w-44 px-2 py-1 bg-slate-700 border border-slate-600 rounded text-white text-xs focus:outline-none focus:border-sky-500"
                          />
                        )}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {expanded && items.length === 0 && !isLoading && (
        <div className="border-t border-slate-700 px-4 py-6 text-center text-slate-500 text-sm">
          Click "Run Pre-Check" to check which machinery instruction manuals are present.
        </div>
      )}
    </div>
  )
}

// ─── Main Page ────────────────────────────────────────────────────────────────

const ManualReview: React.FC = () => {
  const { vesselId } = useParams<{ vesselId: string }>()
  const queryClient = useQueryClient()
  const importFileInputRef = useRef<HTMLInputElement>(null)

  const [filterCategory, setFilterCategory] = useState('')
  const [filterConfidence, setFilterConfidence] = useState('')
  const [filterFilename, setFilterFilename] = useState('')
  const [filterUseful, setFilterUseful] = useState('')
  const [filterBatch, setFilterBatch] = useState<number | 'all'>('all')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(100)
  const [sortBy, setSortBy] = useState('filename')
  const [sortOrder, setSortOrder] = useState('asc')

  const handleSort = (field: string) => {
    if (sortBy === field) {
      setSortOrder(prev => prev === 'asc' ? 'desc' : 'asc')
    } else {
      setSortBy(field)
      setSortOrder('asc')
    }
  }

  const renderSortHeader = (label: string, field: string) => {
    const isSorted = sortBy === field
    return (
      <button
        onClick={() => handleSort(field)}
        className="group inline-flex items-center gap-1 hover:text-white uppercase font-bold tracking-wider text-xs focus:outline-none"
      >
        {label}
        {isSorted ? (
          sortOrder === 'asc' ? <ArrowUp className="h-3 w-3 text-emerald-400" /> : <ArrowDown className="h-3 w-3 text-emerald-400" />
        ) : (
          <ArrowDown className="h-3 w-3 opacity-0 group-hover:opacity-50 transition-opacity" />
        )}
      </button>
    )
  }

  const [edits, setEdits] = useState<Record<string, Partial<Manual>>>({})
  const [screeningPolling, setScreeningPolling] = useState(false)
  const [extractionPolling, setExtractionPolling] = useState(false)
  const [dismissedExtractionBanner, setDismissedExtractionBanner] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [importMessage, setImportMessage] = useState<string | null>(null)
  const [importError, setImportError] = useState<string | null>(null)
  const [loadingManualId, setLoadingManualId] = useState<string | null>(null)
  const [selectedManualForStatus, setSelectedManualForStatus] = useState<Manual | null>(null)
  const [selectedManualForHistory, setSelectedManualForHistory] = useState<Manual | null>(null)
  const [showStatsModal, setShowStatsModal] = useState(false)
  const [showDeletedManualsModal, setShowDeletedManualsModal] = useState(false)
  const [showUntouchedModal, setShowUntouchedModal] = useState(false)
  const [filterUntouchedOnly, setFilterUntouchedOnly] = useState(false)

  const { data: untouchedData, refetch: refetchUntouched } = useQuery<{
    total_untouched: number
    manuals: UntouchedManualItem[]
  }>({
    queryKey: ['untouched-manuals', vesselId],
    queryFn: () => apiClient.get(`/vessels/${vesselId}/manuals/untouched`).then((r) => r.data),
    enabled: !!vesselId,
    staleTime: 5000,
  })

  const handleExtractUntouched = async (manualIds: string[]) => {
    if (!vesselId || manualIds.length === 0) return
    try {
      await apiClient.post(`/vessels/${vesselId}/manuals/extract-selected`, {
        manual_ids: manualIds,
        entity_types: ['component', 'job', 'spare'],
      })
      setDismissedExtractionBanner(false)
      setExtractionPolling(true)
      queryClient.invalidateQueries({ queryKey: ['extraction-status', vesselId] })
      refetchUntouched()
    } catch (err: any) {
      alert(`Failed to start extraction: ${err?.response?.data?.detail ?? err.message}`)
    }
  }

  const { data: deletedManualsList = [] } = useQuery<any[]>({
    queryKey: ['deleted-manuals', vesselId],
    queryFn: async () => {
      const res = await apiClient.get(`/vessels/${vesselId}/manuals/deleted`)
      return res.data
    },
    enabled: !!vesselId,
    staleTime: 10000,
  })
  const [showNoExtractedModal, setShowNoExtractedModal] = useState(false)
  const [modalActiveTab, setModalActiveTab] = useState<'extracted' | 'pending'>('extracted')
  const [queuedExtractionPages, setQueuedExtractionPages] = useState<QueuedPageItem[]>([])

  const handleExtractQueuedPages = async (queuedItems: QueuedPageItem[]) => {
    if (!vesselId || queuedItems.length === 0) return
    const manualIds = Array.from(new Set(queuedItems.map((i) => i.manualId)))
    const entityTypes = Array.from(new Set(queuedItems.map((i) => i.entityType)))
    const manualPagesMap: Record<string, number[]> = {}
    queuedItems.forEach((item) => {
      if (!manualPagesMap[item.manualId]) manualPagesMap[item.manualId] = []
      if (!manualPagesMap[item.manualId].includes(item.page)) {
        manualPagesMap[item.manualId].push(item.page)
      }
    })

    try {
      await apiClient.post(`/vessels/${vesselId}/manuals/extract-selected`, {
        manual_ids: manualIds,
        entity_types: entityTypes,
        manual_pages_map: manualPagesMap,
      })
      setDismissedExtractionBanner(false)
      setExtractionPolling(true)
      queryClient.invalidateQueries({ queryKey: ['extraction-status', vesselId] })
    } catch (err: any) {
      alert(`Failed to trigger extraction on queued pages: ${err?.response?.data?.detail ?? err?.message}`)
    }
  }

  const renderExtractionStatusCell = (m: Manual, edit: Partial<Manual>) => {
    const summary = noExtractedData?.all_manuals_summary?.[m.id]
    const compRef = (edit.pages_with_components_physical as string | undefined) ?? m.pages_with_components_physical ?? m.pages_with_components ?? ''
    const jobRef = (edit.pages_with_jobs_physical as string | undefined) ?? m.pages_with_jobs_physical ?? m.pages_with_jobs ?? ''
    const spareRef = (edit.pages_with_spares_physical as string | undefined) ?? m.pages_with_spares_physical ?? m.pages_with_spares ?? ''
    const hasTargetPages = Boolean(compRef.trim() || jobRef.trim() || spareRef.trim())

    if (!hasTargetPages) {
      return <span className="text-xs text-slate-500 italic">No targets</span>
    }

    if (summary?.is_complete) {
      return (
        <div
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 shadow-sm cursor-default"
          title="All specified pages have extracted records"
        >
          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
          <span>Complete</span>
        </div>
      )
    }

    // Incomplete: render the 3 compact badges
    return (
      <button
        type="button"
        onClick={() => {
          setModalActiveTab('pending')
          setShowNoExtractedModal(true)
        }}
        className="inline-flex items-center gap-1 cursor-pointer hover:opacity-85 transition-opacity focus:outline-none"
        title="Incomplete extraction — click to view extraction pages report"
      >
        <span
          className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[11px] font-bold border transition-colors shadow-xs"
          style={
            (summary?.missing_components_count ?? 0) > 0
              ? { backgroundColor: '#ffe4e6', color: '#9f1239', borderColor: '#fecdd3' }
              : { backgroundColor: '#f1f5f9', color: '#64748b', borderColor: '#e2e8f0' }
          }
          title={`Components: ${summary?.missing_components_count ?? 0} unextracted page(s)`}
        >
          <span style={{ opacity: 0.75, marginRight: '2px', fontWeight: 600 }}>C:</span>
          <span style={{ fontWeight: 800 }}>{summary?.missing_components_count ?? 0}</span>
        </span>
        <span
          className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[11px] font-bold border transition-colors shadow-xs"
          style={
            (summary?.missing_jobs_count ?? 0) > 0
              ? { backgroundColor: '#fef3c7', color: '#78350f', borderColor: '#fcd34d' }
              : { backgroundColor: '#f1f5f9', color: '#64748b', borderColor: '#e2e8f0' }
          }
          title={`Jobs: ${summary?.missing_jobs_count ?? 0} unextracted page(s)`}
        >
          <span style={{ opacity: 0.75, marginRight: '2px', fontWeight: 600 }}>J:</span>
          <span style={{ fontWeight: 800 }}>{summary?.missing_jobs_count ?? 0}</span>
        </span>
        <span
          className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[11px] font-bold border transition-colors shadow-xs"
          style={
            (summary?.missing_spares_count ?? 0) > 0
              ? { backgroundColor: '#ffedd5', color: '#9a3412', borderColor: '#fed7aa' }
              : { backgroundColor: '#f1f5f9', color: '#64748b', borderColor: '#e2e8f0' }
          }
          title={`Spares: ${summary?.missing_spares_count ?? 0} unextracted page(s)`}
        >
          <span style={{ opacity: 0.75, marginRight: '2px', fontWeight: 600 }}>S:</span>
          <span style={{ fontWeight: 800 }}>{summary?.missing_spares_count ?? 0}</span>
        </span>
      </button>
    )
  }
  const [showConfirmModal, setShowConfirmModal] = useState(false)
  const [confirmModalSelectedIds, setConfirmModalSelectedIds] = useState<Set<string> | string[]>(new Set())
  const [confirmModalExtractionType, setConfirmModalExtractionType] = useState<'general' | 'jobs' | 'spares'>('general')
  const [confirmModalIsExtractAll, setConfirmModalIsExtractAll] = useState(false)

  const { data: allManualsConfirmList } = useQuery({
    queryKey: ['all-manuals-confirm-list', vesselId],
    queryFn: () => apiClient.get(`/vessels/${vesselId}/manuals`, { params: { page: 1, page_size: 1000 } }).then((r) => r.data),
    enabled: showConfirmModal && !!vesselId,
  })

  // ── Data queries ──────────────────────────────────────────────────────────

  const { data: noExtractedData } = useQuery({
    queryKey: ['no-extracted-records', vesselId],
    queryFn: () => apiClient.get(`/vessels/${vesselId}/manuals/no-extracted-records`).then((r) => r.data),
    enabled: !!vesselId,
  })

  const { data: batchList = [] } = useQuery<number[]>({
    queryKey: ['manual-batches', vesselId],
    queryFn: () => apiClient.get(`/vessels/${vesselId}/manuals/batches`).then((r) => r.data),
  })

  // Reset to page 1 when filters or sort changes
  useEffect(() => {
    setPage(1)
  }, [filterCategory, filterConfidence, filterFilename, filterUseful, filterBatch, sortBy, sortOrder, pageSize])

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['manuals', vesselId, filterCategory, filterConfidence, filterFilename, filterUseful, filterBatch, page, pageSize, sortBy, sortOrder],
    queryFn: () => {
      const params: Record<string, string | number> = {
        page,
        page_size: pageSize,
        sort_by: sortBy,
        sort_order: sortOrder,
      }
      if (filterCategory) params.category = filterCategory
      if (filterConfidence) params.min_confidence = filterConfidence
      if (filterFilename) params.search = filterFilename
      if (filterUseful) params.useful_for_extraction = filterUseful
      if (filterBatch !== 'all') params.batch_number = filterBatch
      return apiClient
        .get(`/vessels/${vesselId}/manuals`, { params })
        .then((r) => r.data)
    },
    enabled: !!vesselId,
    retry: 1,
    staleTime: 10000,
  })

  const manualsForConfirmModal = useMemo(() => {
    return allManualsConfirmList?.items || data?.items || []
  }, [allManualsConfirmList, data])

  const { data: missingReport } = useQuery({
    queryKey: ['missing-report', vesselId],
    queryFn: () =>
      apiClient.get(`/vessels/${vesselId}/manuals/missing-report`).then((r) => r.data),
    enabled: !!vesselId,
  })

  // ── Screening ─────────────────────────────────────────────────────────────

  const { data: screeningData } = useQuery<ScreeningStatus>({
    queryKey: ['screening-status', vesselId],
    queryFn: () =>
      apiClient.get(`/vessels/${vesselId}/manuals/screening-status`).then((r) => r.data),
    // Always fetch once on mount so we can detect if screening is already running
    enabled: !!vesselId,
    refetchInterval: screeningPolling ? 1500 : false,
  })

  useEffect(() => {
    if (!screeningData) return
    if (screeningData.status === 'running') {
      // Auto-start polling if the server is already screening (e.g. after page reload)
      setScreeningPolling(true)
    }
    if (screeningData.status === 'completed' || screeningData.status === 'failed') {
      setScreeningPolling(false)
      queryClient.invalidateQueries({ queryKey: ['manuals', vesselId] })
    }
  }, [screeningData?.status, vesselId, queryClient])

  const [screenMessage, setScreenMessage] = useState<string | null>(null)

  const screenAllMutation = useMutation({
    mutationFn: () =>
      apiClient.post(`/vessels/${vesselId}/manuals/screen-all`).then((r) => r.data),
    onSuccess: (data) => {
      if (data.started) {
        setScreenMessage(null)
        setScreeningPolling(true)
      } else {
        setScreenMessage(data.message ?? 'No manuals to screen.')
        queryClient.invalidateQueries({ queryKey: ['manuals', vesselId] })
      }
    },
    onError: () => setScreenMessage('Screen All failed — check server logs.'),
  })

  // ── Extraction ────────────────────────────────────────────────────────────

  const { data: extractionData } = useQuery<ExtractionStatus>({
    queryKey: ['extraction-status', vesselId],
    queryFn: () =>
      apiClient.get(`/vessels/${vesselId}/extraction-status`).then((r) => r.data),
    enabled: !!vesselId,
    refetchInterval: (query) => {
      const state = query?.state?.data as ExtractionStatus | undefined
      return (extractionPolling || state?.status === 'running' || state?.status === 'paused') ? 3500 : false
    },
  })

  const prevExtractionStatusRef = useRef(extractionData?.status)
  const [toastError, setToastError] = useState<string | null>(null)
  const lastShownErrorRef = useRef<string | null>(null)

  useEffect(() => {
    const err = extractionData?.last_error?.trim()
    if (err && err !== lastShownErrorRef.current) {
      lastShownErrorRef.current = err
      setToastError(err)
    }
    if (!err) {
      lastShownErrorRef.current = null
    }
  }, [extractionData?.last_error])

  useEffect(() => {
    if (!toastError) return
    const timer = setTimeout(() => setToastError(null), 12000)
    return () => clearTimeout(timer)
  }, [toastError])

  useEffect(() => {
    if (extractionData?.status === 'completed' || extractionData?.status === 'failed' || extractionData?.status === 'idle') {
      setExtractionPolling(false)
      queryClient.invalidateQueries({ queryKey: ['manuals', vesselId] })
    }

    if (prevExtractionStatusRef.current === 'running' && extractionData?.status === 'completed') {
      setDismissedExtractionBanner(false)
      queryClient.invalidateQueries({ queryKey: ['no-extracted-records', vesselId] })
      // Auto-refresh without popping up uninvited modals
    }
    prevExtractionStatusRef.current = extractionData?.status
  }, [extractionData?.status, vesselId, queryClient])

  const extractAllMutation = useMutation({
    mutationFn: async () => {
      await saveManualEdits()
      return apiClient.post(`/vessels/${vesselId}/extract-all`).then((r) => r.data)
    },
    onSuccess: (data) => {
      if (data.started) {
        setDismissedExtractionBanner(false)
        setExtractionPolling(true)
        queryClient.setQueryData(['extraction-status', vesselId], (old: any) => ({
          ...old,
          status: 'running',
          done: 0,
          total: data.total || old?.total || 1,
        }))
        queryClient.invalidateQueries({ queryKey: ['extraction-status', vesselId] })
      }
    },
  })

  const screenSelectedMutation = useMutation({
    mutationFn: () =>
      apiClient
        .post(`/vessels/${vesselId}/manuals/screen-selected`, { manual_ids: Array.from(selectedIds) })
        .then((r) => r.data),
    onSuccess: (data) => {
      if (data.started) setScreeningPolling(true)
    },
  })

  const extractSelectedMutation = useMutation({
    mutationFn: async (args: string[] | { manualIds: string[]; manualPagesMap?: Record<string, number[]>; scope?: string }) => {
      const manualIds = Array.isArray(args) ? args : args.manualIds
      const manualPagesMap = Array.isArray(args) ? undefined : args.manualPagesMap
      const scope = Array.isArray(args) ? undefined : args.scope

      await saveManualEdits(manualIds)
      const targetModels: Record<string, string> = {}
      manualIds.forEach((id) => {
        const m = manuals.find((x) => x.id === id)
        const edit = edits[id]
        const tm = (edit?.target_model as string | undefined) ?? m?.target_model
        if (tm && tm.trim()) {
          targetModels[id] = tm.trim()
        }
      })
      return apiClient
        .post(`/vessels/${vesselId}/manuals/extract-selected`, {
          manual_ids: manualIds,
          target_models: targetModels,
          manual_pages_map: manualPagesMap,
          scope: scope,
        })
        .then((r) => r.data)
    },
    onSuccess: (data) => {
      if (data.started) {
        setDismissedExtractionBanner(false)
        setExtractionPolling(true)
        queryClient.setQueryData(['extraction-status', vesselId], (old: any) => ({
          ...old,
          status: 'running',
          done: 0,
          total: data.total || old?.total || 1,
        }))
        queryClient.invalidateQueries({ queryKey: ['extraction-status', vesselId] })
      } else {
        alert(data.message || 'Extraction could not start. Please verify reference page numbers.')
      }
    },
    onError: (err: any) => {
      alert(`Extraction failed to start: ${err?.response?.data?.detail ?? err?.message}`)
    },
  })

  const extractSelectedSparesOnlyMutation = useMutation({
    mutationFn: async (args: string[] | { manualIds: string[]; manualPagesMap?: Record<string, number[]>; scope?: string }) => {
      const manualIds = Array.isArray(args) ? args : args.manualIds
      const manualPagesMap = Array.isArray(args) ? undefined : args.manualPagesMap
      const scope = Array.isArray(args) ? undefined : args.scope

      await saveManualEdits(manualIds)
      const targetModels: Record<string, string> = {}
      manualIds.forEach((id) => {
        const m = manuals.find((x) => x.id === id)
        const edit = edits[id]
        const tm = (edit?.target_model as string | undefined) ?? m?.target_model
        if (tm && tm.trim()) {
          targetModels[id] = tm.trim()
        }
      })
      return apiClient
        .post(`/vessels/${vesselId}/manuals/extract-selected`, {
          manual_ids: manualIds,
          entity_types: ['spare'],
          target_models: targetModels,
          manual_pages_map: manualPagesMap,
          scope: scope,
        })
        .then((r) => r.data)
    },
    onSuccess: (data) => {
      if (data.started) {
        setDismissedExtractionBanner(false)
        setExtractionPolling(true)
        queryClient.setQueryData(['extraction-status', vesselId], (old: any) => ({
          ...old,
          status: 'running',
          done: 0,
          total: data.total || old?.total || 1,
        }))
        queryClient.invalidateQueries({ queryKey: ['extraction-status', vesselId] })
      } else {
        alert(data.message || 'Spares extraction could not start. Please check that Spare reference pages are saved.')
      }
    },
    onError: (err: any) => {
      alert(`Spares extraction failed to start: ${err?.response?.data?.detail ?? err?.message}`)
    },
  })

  const extractSelectedJobsOnlyMutation = useMutation({
    mutationFn: async (args: string[] | { manualIds: string[]; manualPagesMap?: Record<string, number[]>; scope?: string }) => {
      const manualIds = Array.isArray(args) ? args : args.manualIds
      const manualPagesMap = Array.isArray(args) ? undefined : args.manualPagesMap
      const scope = Array.isArray(args) ? undefined : args.scope

      await saveManualEdits(manualIds)
      const targetModels: Record<string, string> = {}
      manualIds.forEach((id) => {
        const m = manuals.find((x) => x.id === id)
        const edit = edits[id]
        const tm = (edit?.target_model as string | undefined) ?? m?.target_model
        if (tm && tm.trim()) {
          targetModels[id] = tm.trim()
        }
      })
      return apiClient
        .post(`/vessels/${vesselId}/manuals/extract-selected`, {
          manual_ids: manualIds,
          entity_types: ['job'],
          target_models: targetModels,
          manual_pages_map: manualPagesMap,
          scope: scope,
        })
        .then((r) => r.data)
    },
    onSuccess: (data) => {
      if (data.started) {
        setDismissedExtractionBanner(false)
        setExtractionPolling(true)
        queryClient.setQueryData(['extraction-status', vesselId], (old: any) => ({
          ...old,
          status: 'running',
          done: 0,
          total: data.total || old?.total || 1,
        }))
        queryClient.invalidateQueries({ queryKey: ['extraction-status', vesselId] })
      } else {
        alert(data.message || 'Job extraction could not start. Please check that Job reference pages are saved for the selected manual.')
      }
    },
    onError: (err: any) => {
      alert(`Job extraction failed to start: ${err?.response?.data?.detail ?? err?.message}`)
    },
  })

  const handleExtractAllClick = useCallback(() => {
    setConfirmModalIsExtractAll(true)
    setConfirmModalSelectedIds(new Set())
    setConfirmModalExtractionType('general')
    setShowConfirmModal(true)
  }, [])

  const handleExtractSelectedClick = useCallback(() => {
    setConfirmModalIsExtractAll(false)
    setConfirmModalSelectedIds(selectedIds)
    setConfirmModalExtractionType('general')
    setShowConfirmModal(true)
  }, [selectedIds])

  const handleExtractJobsClick = useCallback(() => {
    setConfirmModalIsExtractAll(false)
    setConfirmModalSelectedIds(selectedIds)
    setConfirmModalExtractionType('jobs')
    setShowConfirmModal(true)
  }, [selectedIds])

  const handleExtractSparesClick = useCallback(() => {
    setConfirmModalIsExtractAll(false)
    setConfirmModalSelectedIds(selectedIds)
    setConfirmModalExtractionType('spares')
    setShowConfirmModal(true)
  }, [selectedIds])

  const handleConfirmExtraction = useCallback(
    async (
      finalIds: string[],
      type: 'general' | 'jobs' | 'spares',
      scope: 'pending' | 'full' = 'pending',
      manualPagesMap?: Record<string, number[]>
    ) => {
      setShowConfirmModal(false)
      const payload = {
        manualIds: finalIds,
        manualPagesMap: manualPagesMap,
        scope: scope,
      }
      if (type === 'general') {
        extractSelectedMutation.mutate(payload)
      } else if (type === 'jobs') {
        extractSelectedJobsOnlyMutation.mutate(payload)
      } else if (type === 'spares') {
        extractSelectedSparesOnlyMutation.mutate(payload)
      }
    },
    [extractSelectedMutation, extractSelectedJobsOnlyMutation, extractSelectedSparesOnlyMutation]
  )

  const pauseScreeningMutation = useMutation({
    mutationFn: () =>
      apiClient.post(`/vessels/${vesselId}/screening-pause`).then((r) => r.data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['screening-status', vesselId] })
    },
  })

  const resumeScreeningMutation = useMutation({
    mutationFn: () =>
      apiClient.post(`/vessels/${vesselId}/screening-resume`).then((r) => r.data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['screening-status', vesselId] })
    },
  })

  const stopScreeningMutation = useMutation({
    mutationFn: () =>
      apiClient.post(`/vessels/${vesselId}/screening-stop`).then((r) => r.data),
    onSuccess: () => {
      setScreeningPolling(false)
      queryClient.invalidateQueries({ queryKey: ['screening-status', vesselId] })
      queryClient.invalidateQueries({ queryKey: ['manuals', vesselId] })
    },
  })

  const pauseExtractMutation = useMutation({
    mutationFn: () =>
      apiClient.post(`/vessels/${vesselId}/extract-pause`).then((r) => r.data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['extraction-status', vesselId] })
    },
  })

  const resumeExtractMutation = useMutation({
    mutationFn: () =>
      apiClient.post(`/vessels/${vesselId}/extract-resume`).then((r) => r.data),
    onSuccess: () => {
      setExtractionPolling(true)
      setDismissedExtractionBanner(false)
      queryClient.invalidateQueries({ queryKey: ['extraction-status', vesselId] })
      queryClient.invalidateQueries({ queryKey: ['manuals', vesselId] })
    },
  })

  const stopExtractMutation = useMutation({
    mutationFn: () =>
      apiClient.post(`/vessels/${vesselId}/extract-stop`).then((r) => r.data),
    onSuccess: () => {
      setExtractionPolling(false)
      setDismissedExtractionBanner(true)
      queryClient.invalidateQueries({ queryKey: ['extraction-status', vesselId] })
      queryClient.invalidateQueries({ queryKey: ['manuals', vesselId] })
    },
  })

  // ── Editing / saving ──────────────────────────────────────────────────────

  const saveMutation = useMutation({
    mutationFn: ({ manualId, data }: { manualId: string; data: Partial<Manual> }) =>
      apiClient.patch(`/vessels/${vesselId}/manuals/${manualId}`, data).then((r) => r.data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['manuals', vesselId] })
      queryClient.invalidateQueries({ queryKey: ['no-extracted-records', vesselId] })
      setEdits({})
    },
  })

  const lockedManualIds = useMemo(() => {
    if (!extractionData || (extractionData.status !== 'running' && extractionData.status !== 'paused')) {
      return new Set<string>()
    }
    if (Array.isArray(extractionData.active_manual_ids) && extractionData.active_manual_ids.length > 0) {
      return new Set<string>(extractionData.active_manual_ids)
    }
    return new Set<string>()
  }, [extractionData])

  const saveManualEdits = useCallback(async (manualIds?: string[]) => {
    const targetIds = manualIds ?? Object.keys(edits)
    const pending = targetIds
      .map((manualId) => {
        let data = edits[manualId]
        if (data && lockedManualIds.has(manualId) && !manualIds) {
          const clean = { ...data }
          delete clean.pages_with_components_physical
          delete clean.pages_with_jobs_physical
          delete clean.pages_with_spares_physical
          delete clean.pages_with_components
          delete clean.pages_with_jobs
          delete clean.pages_with_spares
          data = clean
        }
        return { manualId, data }
      })
      .filter((entry): entry is { manualId: string; data: Partial<Manual> } => !!entry.data && Object.keys(entry.data).length > 0)

    if (pending.length === 0) return

    for (const entry of pending) {
      await saveMutation.mutateAsync(entry)
    }
  }, [edits, lockedManualIds, saveMutation])

  const exportScreeningMutation = useMutation({
    mutationFn: () =>
      apiClient.get(`/vessels/${vesselId}/manuals/export-screening`, {
        params: {
          ...(filterCategory ? { category: filterCategory } : {}),
          ...(filterConfidence ? { min_confidence: Number(filterConfidence) } : {}),
          ...(filterFilename ? { search: filterFilename } : {}),
          ...(filterUseful ? { useful_for_extraction: filterUseful } : {}),
          sort_by: sortBy,
          sort_order: sortOrder,
        },
        responseType: 'blob',
      }),
    onSuccess: (response) => {
      const filename = parseDownloadFilename(
        response.headers['content-disposition'],
        'manual_review_export.xlsx',
      )
      triggerBlobDownload(response.data, filename)
      setImportError(null)
    },
    onError: () => {
      setImportError('Export failed. Please try again or check server logs.')
    },
  })

  const downloadTemplateMutation = useMutation({
    mutationFn: () =>
      apiClient.get(`/vessels/${vesselId}/manuals/screening-template`, {
        responseType: 'blob',
      }),
    onSuccess: (response) => {
      const filename = parseDownloadFilename(
        response.headers['content-disposition'],
        'manual_review_template.xlsx',
      )
      triggerBlobDownload(response.data, filename)
      setImportError(null)
    },
    onError: () => {
      setImportError('Template download failed. Please try again.')
    },
  })

  const importScreeningMutation = useMutation({
    mutationFn: async (file: File) => {
      const formData = new FormData()
      formData.append('file', file)
      const response = await apiClient.post(`/vessels/${vesselId}/manuals/import-screening`, formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      })
      return response.data as { message: string; updated: number; skipped: number; errors?: string[] }
    },
    onSuccess: (data) => {
      setImportMessage(data.message)
      setImportError(data.errors?.length ? data.errors.join(' | ') : null)
      setEdits({})
      setSelectedIds(new Set())
      queryClient.invalidateQueries({ queryKey: ['manuals', vesselId] })
    },
    onError: (error: any) => {
      const detail = error?.response?.data?.detail
      setImportError(detail ?? 'Import failed. Please check the Excel format and try again.')
      setImportMessage(null)
    },
  })

  const triggerClassificationMutation = useMutation({
    mutationFn: (manualId: string) =>
      apiClient.post(`/vessels/${vesselId}/manuals/${manualId}/trigger-classification`).then((r) => r.data),
  })

  // ── Delete ────────────────────────────────────────────────────────────────

  const deleteMutation = useMutation({
    mutationFn: (manualId: string) =>
      apiClient.delete(`/vessels/${vesselId}/manuals/${manualId}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['manuals', vesselId] })
      setSelectedIds(new Set())
    },
  })

  const handleDeleteSelected = useCallback(async () => {
    if (!window.confirm(`Delete ${selectedIds.size} manual(s)? This cannot be undone.`)) return
    for (const id of Array.from(selectedIds)) {
      await deleteMutation.mutateAsync(id)
    }
  }, [selectedIds, deleteMutation])

  // ── Edit helpers ──────────────────────────────────────────────────────────

  const handleEdit = useCallback((manualId: string, field: keyof Manual, value: string) => {
    if (
      lockedManualIds.has(manualId) &&
      (field === 'pages_with_components_physical' ||
        field === 'pages_with_jobs_physical' ||
        field === 'pages_with_spares_physical' ||
        field === 'pages_with_components' ||
        field === 'pages_with_jobs' ||
        field === 'pages_with_spares')
    ) {
      return
    }
    setEdits((prev) => ({ ...prev, [manualId]: { ...prev[manualId], [field]: value } }))
  }, [lockedManualIds])

  const handleSaveAll = useCallback(() => {
    Object.entries(edits).forEach(([manualId, changes]) => {
      let data = changes
      if (lockedManualIds.has(manualId)) {
        const clean = { ...changes }
        delete clean.pages_with_components_physical
        delete clean.pages_with_jobs_physical
        delete clean.pages_with_spares_physical
        delete clean.pages_with_components
        delete clean.pages_with_jobs
        delete clean.pages_with_spares
        data = clean
      }
      if (Object.keys(data).length > 0) {
        saveMutation.mutate({ manualId, data })
      }
    })
  }, [edits, lockedManualIds, saveMutation])

  const handleImportExcel = useCallback((event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    if (!window.confirm('Import this screening Excel and overwrite the current screening values for matched manuals?')) {
      return
    }
    setImportMessage(null)
    setImportError(null)
    importScreeningMutation.mutate(file)
  }, [importScreeningMutation])

  // ── Selection ─────────────────────────────────────────────────────────────

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      next.has(id) ? next.delete(id) : next.add(id)
      return next
    })
  }

  const toggleSelectAll = () => {
    const pageIds = manuals.map((m) => m.id)
    const allPageSelected = pageIds.length > 0 && pageIds.every((id) => selectedIds.has(id))
    if (allPageSelected) {
      setSelectedIds((prev) => {
        const next = new Set(prev)
        pageIds.forEach((id) => next.delete(id))
        return next
      })
    } else {
      setSelectedIds((prev) => {
        const next = new Set(prev)
        pageIds.forEach((id) => next.add(id))
        return next
      })
    }
  }

  // ── Derived state ─────────────────────────────────────────────────────────

  const isBackendScreening = screeningData?.status === 'running' || screeningData?.status === 'paused'
  const isScreening =
    isBackendScreening ||
    screenAllMutation.isPending ||
    screenSelectedMutation.isPending

  const isBackendExtracting = extractionData?.status === 'running' || extractionData?.status === 'paused'
  const isExtracting =
    isBackendExtracting ||
    extractAllMutation.isPending ||
    extractSelectedMutation.isPending ||
    extractSelectedSparesOnlyMutation.isPending ||
    extractSelectedJobsOnlyMutation.isPending
  const screeningProgress = screeningData && screeningData.total > 0
    ? Math.round((screeningData.done / screeningData.total) * 100) : 0
  const extractionProgress = extractionData && extractionData.total > 0
    ? Math.min(100, Math.max(0, Math.round((extractionData.done / extractionData.total) * 100))) : 0

  const untouchedIdSet = useMemo(() => new Set((untouchedData?.manuals ?? []).map((m) => m.id)), [untouchedData])

  const manuals: Manual[] = useMemo(() => {
    let raw: Manual[] = data?.items ?? []
    if (filterUntouchedOnly) {
      raw = raw.filter((m) => untouchedIdSet.has(m.id))
    }
    if (sortBy !== 'extraction_status') return raw
    const list = [...raw]
    list.sort((a, b) => {
      const summaryA = noExtractedData?.all_manuals_summary?.[a.id]
      const summaryB = noExtractedData?.all_manuals_summary?.[b.id]

      const getScore = (m: Manual, s: any) => {
        const compRef = (edits[m.id]?.pages_with_components_physical as string | undefined) ?? m.pages_with_components_physical ?? m.pages_with_components ?? ''
        const jobRef = (edits[m.id]?.pages_with_jobs_physical as string | undefined) ?? m.pages_with_jobs_physical ?? m.pages_with_jobs ?? ''
        const spareRef = (edits[m.id]?.pages_with_spares_physical as string | undefined) ?? m.pages_with_spares_physical ?? m.pages_with_spares ?? ''
        const hasTarget = Boolean(compRef.trim() || jobRef.trim() || spareRef.trim())
        if (!hasTarget) return 999999
        if (s?.is_complete) return 0
        return s?.total_missing_pages_count ?? 1
      }

      const scoreA = getScore(a, summaryA)
      const scoreB = getScore(b, summaryB)

      return sortOrder === 'asc' ? scoreA - scoreB : scoreB - scoreA
    })
    return list
  }, [data?.items, sortBy, sortOrder, noExtractedData, edits, filterUntouchedOnly, untouchedIdSet])
  const total: number = data?.total ?? 0
  const gaps: Gap[] = missingReport?.gaps ?? []

  const completedManualsCount = useMemo(() => {
    if (noExtractedData?.total_completed_manuals !== undefined) {
      return noExtractedData.total_completed_manuals
    }
    if (!noExtractedData?.all_manuals_summary) return 0
    return Object.values(noExtractedData.all_manuals_summary).filter((s: any) => s.is_complete).length
  }, [noExtractedData])

  const targetedManualsCount = useMemo(() => {
    if (noExtractedData?.total_targeted_manuals !== undefined) {
      return noExtractedData.total_targeted_manuals
    }
    if (!noExtractedData?.all_manuals_summary) return 0
    return Object.values(noExtractedData.all_manuals_summary).filter((s: any) => s.has_target_pages).length
  }, [noExtractedData])

  // ── Render ────────────────────────────────────────────────────────────────

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-white">Manual Review</h1>
          <p className="mt-1 text-sm text-slate-400">
            Review classifications, run screening, and extract data using Claude AI.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {Object.keys(edits).length > 0 && (
            <button
              onClick={handleSaveAll}
              disabled={saveMutation.isPending}
              className="flex items-center gap-2 rounded-lg bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-500 disabled:opacity-50 shadow"
            >
              <Save className="h-4 w-4" />
              Save {Object.keys(edits).length}
            </button>
          )}
          <button
            onClick={() => setShowStatsModal(true)}
            className="flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-sm font-medium text-slate-200 hover:bg-slate-700 transition-colors shadow"
          >
            <BarChart3 className="h-4 w-4 text-sky-400" />
            <span>Statistics</span>
          </button>
          <button
            onClick={() => setShowDeletedManualsModal(true)}
            className="flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-sm font-medium text-slate-200 hover:bg-slate-700 hover:text-white transition-colors shadow"
            title="View deleted manuals archive, extraction history, and restore"
          >
            <Archive className="h-4 w-4 text-rose-400" />
            <span>Deleted Manuals</span>
            {deletedManualsList.length > 0 && (
              <span className="px-1.5 py-0.5 text-xs rounded-full bg-rose-950/80 border border-rose-700 text-rose-300 font-bold">
                {deletedManualsList.length}
              </span>
            )}
          </button>
        </div>
      </div>

      {/* Actions Toolbar Panel */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/40 p-4 shadow-md space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-4">
          {/* Screening Actions Group */}
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[10px] uppercase font-bold text-slate-500 tracking-wider mr-1.5">Screening:</span>
            <button
              onClick={() => screenAllMutation.mutate()}
              disabled={isScreening}
              className="flex items-center gap-1.5 rounded-lg bg-violet-700 border border-violet-700 hover:bg-violet-600 disabled:opacity-60 text-xs font-semibold text-white px-3 py-1.5 transition-colors"
            >
              {isScreening ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <ScanSearch className="h-3.5 w-3.5" />}
              <span>{isScreening ? `Screening ${screeningData?.done ?? 0}/${screeningData?.total ?? '...'}` : 'Screen All'}</span>
            </button>
            {selectedIds.size > 0 && (
              <button
                onClick={() => screenSelectedMutation.mutate()}
                disabled={isScreening || screenSelectedMutation.isPending}
                className="flex items-center gap-1.5 rounded-lg bg-violet-600 border border-violet-600 hover:bg-violet-500 disabled:opacity-60 text-xs font-semibold text-white px-3 py-1.5 transition-colors"
              >
                <ScanSearch className="h-3.5 w-3.5" />
                <span>Screen Selected ({selectedIds.size})</span>
              </button>
            )}
            <button
              onClick={() => exportScreeningMutation.mutate()}
              disabled={exportScreeningMutation.isPending}
              className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700 disabled:opacity-50 text-xs font-medium px-3 py-1.5 transition-colors"
            >
              <Download className="h-3.5 w-3.5" />
              <span>{exportScreeningMutation.isPending ? 'Exporting...' : 'Export Screening'}</span>
            </button>
            <input
              ref={importFileInputRef}
              type="file"
              accept=".xlsx"
              className="hidden"
              onChange={handleImportExcel}
            />
            <button
              onClick={() => importFileInputRef.current?.click()}
              disabled={importScreeningMutation.isPending}
              className="flex items-center gap-1.5 rounded-lg bg-amber-700 hover:bg-amber-600 disabled:opacity-50 text-xs font-semibold text-white px-3 py-1.5 transition-colors"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>{importScreeningMutation.isPending ? 'Importing...' : 'Import Screening'}</span>
            </button>
          </div>

          {/* Extraction Actions Group */}
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[10px] uppercase font-bold text-slate-500 tracking-wider mr-1.5">Extraction:</span>
            <button
              onClick={handleExtractAllClick}
              disabled={isExtracting}
              className="flex items-center gap-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-600 disabled:opacity-60 text-xs font-semibold text-white px-3 py-1.5 transition-colors"
            >
              {isExtracting ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Zap className="h-3.5 w-3.5" />}
              <span>{isExtracting ? `Extracting ${extractionData?.done ?? 0}/${extractionData?.total ?? '...'}` : 'Extract All'}</span>
            </button>
            {selectedIds.size > 0 && (
              <>
                <button
                  onClick={handleExtractSelectedClick}
                  disabled={isExtracting || extractSelectedMutation.isPending}
                  className="flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-xs font-semibold text-white px-3 py-1.5 transition-colors"
                >
                  <Zap className="h-3.5 w-3.5" />
                  <span>Extract Selected ({selectedIds.size})</span>
                </button>
                <button
                  onClick={handleExtractJobsClick}
                  disabled={isExtracting || extractSelectedJobsOnlyMutation.isPending}
                  className="flex items-center gap-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-60 text-xs font-semibold text-white px-3 py-1.5 transition-colors"
                >
                  <Zap className="h-3.5 w-3.5" />
                  <span>Extract Jobs Only ({selectedIds.size})</span>
                </button>
                <button
                  onClick={handleExtractSparesClick}
                  disabled={isExtracting || extractSelectedSparesOnlyMutation.isPending}
                  className="flex items-center gap-1.5 rounded-lg bg-teal-600 hover:bg-teal-500 disabled:opacity-60 text-xs font-semibold text-white px-3 py-1.5 transition-colors"
                >
                  <Zap className="h-3.5 w-3.5" />
                  <span>Extract Spares Only ({selectedIds.size})</span>
                </button>
              </>
            )}
          </div>

          {/* Admin / Utility Group */}
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[10px] uppercase font-bold text-slate-500 tracking-wider mr-1.5">Admin:</span>
            <button
              onClick={() => downloadTemplateMutation.mutate()}
              disabled={downloadTemplateMutation.isPending}
              className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700 disabled:opacity-50 text-xs font-medium px-3 py-1.5 transition-colors"
            >
              <FileText className="h-3.5 w-3.5" />
              <span>{downloadTemplateMutation.isPending ? 'Preparing...' : 'Template'}</span>
            </button>
            <button
              onClick={() => setShowDeletedManualsModal(true)}
              className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700 text-xs font-medium px-3 py-1.5 transition-colors"
              title="View deleted manuals archive and extraction history"
            >
              <Archive className="h-3.5 w-3.5 text-rose-400" />
              <span>Deleted ({deletedManualsList.length})</span>
            </button>
            {selectedIds.size > 0 && (
              <button
                onClick={handleDeleteSelected}
                disabled={deleteMutation.isPending}
                className="flex items-center gap-1.5 rounded-lg bg-red-800 hover:bg-red-700 disabled:opacity-50 text-xs font-semibold text-white px-3 py-1.5 transition-colors"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Delete {selectedIds.size}</span>
              </button>
            )}
          </div>
        </div>
      </div>

      <div className="rounded-xl border border-amber-700 bg-amber-900/20 px-4 py-3 text-sm text-amber-200">
        Export the current review list to Excel, update it offline, then import it back. Import overwrites the current screening values for matched manuals, so the imported refs take priority over auto-screening.
      </div>

      {importMessage && (
        <div className="rounded-xl border border-emerald-700 bg-emerald-900/20 px-4 py-3 text-sm text-emerald-300">
          {importMessage}
        </div>
      )}

      {importError && (
        <div className="rounded-xl border border-red-700 bg-red-900/20 px-4 py-3 text-sm text-red-300">
          {importError}
        </div>
      )}

      {/* Pre-Check panel — inline */}
      <PreCheckPanel vesselId={vesselId!} />

      {/* Screen All message banner */}
      {screenMessage && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-700 bg-slate-800 px-4 py-3 text-sm text-slate-300">
          <span>{screenMessage}</span>
          <button onClick={() => setScreenMessage(null)} className="text-slate-500 hover:text-slate-300 text-xs">✕</button>
        </div>
      )}

      {/* Screening complete banner */}
      {!isScreening && screeningData?.status === 'completed' && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-400 px-4 py-3 text-sm text-black font-bold shadow-lg">
          <CheckCircle2 className="h-5 w-5 shrink-0 text-black animate-bounce" />
          <span>
            Screening complete — {screeningData.total} manual{screeningData.total !== 1 ? 's' : ''} classified. Review the categories below, then run Extract Selected on instruction manuals.
          </span>
        </div>
      )}

      {/* Extraction complete banner */}
      {!isExtracting && !dismissedExtractionBanner && extractionData?.status === 'completed' && (
        <div className="flex items-center justify-between rounded-xl border border-emerald-700 bg-emerald-900/20 px-4 py-3 text-sm text-emerald-400">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-5 w-5 shrink-0" />
            <span>Extraction complete — {extractionData.total} manual{extractionData.total !== 1 ? 's' : ''} processed. Check Components, Jobs &amp; Spares pages.</span>
          </div>
          <button
            onClick={() => setDismissedExtractionBanner(true)}
            className="text-xs text-emerald-300 hover:text-white px-2.5 py-1 rounded bg-emerald-800/40 hover:bg-emerald-700/50 transition-colors"
            title="Dismiss notification"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Screening progress bar */}
      {isBackendScreening && screeningData && screeningData.total > 0 && (
        <div className="rounded-xl border border-violet-700 bg-violet-900/20 p-4 space-y-3">
            <div className="flex items-center justify-between text-sm">
              <span className="font-medium text-violet-300 flex items-center gap-1.5">
                <span className={`h-2.5 w-2.5 rounded-full ${screeningData.status === 'paused' ? 'bg-amber-500 animate-pulse' : 'bg-violet-500 animate-ping'}`} />
                {screeningData.status === 'paused' ? 'Screening Paused' : 'Screening manuals...'} {screeningData.done} / {screeningData.total} manuals
              </span>
              <div className="flex items-center gap-2">
                {screeningData.status === 'paused' ? (
                  <button
                    onClick={() => resumeScreeningMutation.mutate()}
                    disabled={resumeScreeningMutation.isPending}
                    className="flex items-center gap-1 px-2 py-0.5 text-xs font-semibold rounded bg-violet-600 hover:bg-violet-500 text-white disabled:opacity-40 transition"
                    title="Resume screening"
                  >
                    <Play className="h-3 w-3" /> Resume
                  </button>
                ) : (
                  <button
                    onClick={() => pauseScreeningMutation.mutate()}
                    disabled={pauseScreeningMutation.isPending}
                    className="flex items-center gap-1 px-2 py-0.5 text-xs font-semibold rounded bg-amber-600 hover:bg-amber-500 text-white disabled:opacity-40 transition"
                    title="Pause screening (finishing active manual...)"
                  >
                    <Pause className="h-3 w-3" /> Pause
                  </button>
                )}
                <button
                  onClick={() => stopScreeningMutation.mutate()}
                  disabled={stopScreeningMutation.isPending}
                  className="flex items-center gap-1 px-2 py-0.5 text-xs font-semibold rounded bg-red-700 hover:bg-red-600 text-white disabled:opacity-40 transition"
                  title="Stop/Cancel screening"
                >
                  <Square className="h-3 w-3" /> Stop
                </button>
                <span className="text-violet-400 font-bold ml-2">{screeningProgress}%</span>
              </div>
            </div>
            <div className="h-2 w-full rounded-full bg-slate-800 overflow-hidden">
              <div className="h-2 rounded-full bg-violet-500 transition-all duration-500" style={{ width: `${screeningProgress}%` }} />
            </div>

          {screeningData.current_manual_name && (
            <div className="space-y-1.5 bg-slate-900/40 rounded-lg p-3 border border-violet-950/40 text-xs">
              <div className="text-violet-400 font-medium truncate">
                Active: {screeningData.current_manual_name}
              </div>
              <div className="text-slate-400 italic">
                {screeningData.detailed_status || 'Initializing screening...'}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Top-right AI failure toaster */}
      {toastError && (
        <div
          role="alert"
          className="fixed top-4 right-4 z-50 max-w-md w-full sm:w-auto rounded-xl border border-rose-500/50 bg-slate-900/95 backdrop-blur-md shadow-2xl shadow-rose-950/50 p-4 flex items-start gap-3 animate-in fade-in slide-in-from-top-2"
        >
          <AlertTriangle className="h-5 w-5 text-rose-400 shrink-0 mt-0.5" />
          <div className="flex-1 min-w-0">
            <p className="text-sm font-semibold text-rose-200">AI Extraction Failed</p>
            <p className="text-xs text-rose-300/90 mt-0.5 break-words">{toastError}</p>
          </div>
          <button
            type="button"
            onClick={() => setToastError(null)}
            className="text-slate-400 hover:text-white transition p-0.5 rounded"
            aria-label="Dismiss error notification"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Resume interrupted/stopped extraction banner */}
      {!isBackendExtracting && extractionData?.can_resume && (extractionData.resume_remaining ?? 0) > 0 && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="text-sm font-medium text-amber-200 flex items-center gap-2">
              <Play className="h-4 w-4 text-amber-400" />
              Extraction interrupted with {extractionData.resume_remaining} of {extractionData.resume_total ?? extractionData.resume_remaining} manual{(extractionData.resume_total ?? extractionData.resume_remaining) !== 1 ? 's' : ''} remaining
            </div>
            <p className="text-xs text-amber-300/80">
              {extractionData.resume_done ?? 0} manual{(extractionData.resume_done ?? 0) !== 1 ? 's' : ''} already completed. Resume from where it left off without re-extracting finished manuals.
            </p>
          </div>
          <button
            onClick={() => resumeExtractMutation.mutate()}
            disabled={resumeExtractMutation.isPending}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 disabled:opacity-40 transition"
          >
            <Play className="h-3.5 w-3.5" />
            {resumeExtractMutation.isPending ? 'Resuming...' : 'Resume Extraction'}
          </button>
        </div>
      )}

      {/* Extraction progress bar */}
      {isBackendExtracting && extractionData && extractionData.total > 0 && (
        <div className="rounded-xl border border-emerald-700 bg-emerald-900/20 p-4 space-y-3">
          <div className="space-y-2">
            <div className="flex items-center justify-between text-sm">
              <span className="font-medium text-emerald-300 flex items-center gap-1.5">
                <span className={`h-2.5 w-2.5 rounded-full ${extractionData.status === 'paused' ? 'bg-amber-500 animate-pulse' : 'bg-emerald-500 animate-ping'}`} />
                {extractionData.status === 'paused' ? 'Extraction Paused' : 'Extracting manuals...'} {extractionData.done} / {extractionData.total} manuals
                {extractionData.active_manual_ids && extractionData.active_manual_ids.length > 0 && (
                  <span className="inline-flex items-center gap-1 rounded bg-amber-500/10 border border-amber-500/30 px-2 py-0.5 text-xs text-amber-300 ml-2" title="Page references are locked until all selected manuals finish extracting">
                    <Lock className="h-3 w-3" />
                    {extractionData.active_manual_ids.length} manual{extractionData.active_manual_ids.length !== 1 ? 's' : ''} locked
                  </span>
                )}
              </span>
              <div className="flex items-center gap-2">
                {extractionData.status === 'paused' ? (
                  <button
                    onClick={() => resumeExtractMutation.mutate()}
                    disabled={resumeExtractMutation.isPending}
                    className="flex items-center gap-1 px-2 py-0.5 text-xs font-semibold rounded bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-40 transition"
                    title="Resume extraction"
                  >
                    <Play className="h-3 w-3" /> Resume
                  </button>
                ) : (
                  <button
                    onClick={() => pauseExtractMutation.mutate()}
                    disabled={pauseExtractMutation.isPending}
                    className="flex items-center gap-1 px-2 py-0.5 text-xs font-semibold rounded bg-amber-600 hover:bg-amber-500 text-white disabled:opacity-40 transition"
                    title="Pause extraction (finishing active manual...)"
                  >
                    <Pause className="h-3 w-3" /> Pause
                  </button>
                )}
                <button
                  onClick={() => stopExtractMutation.mutate()}
                  disabled={stopExtractMutation.isPending}
                  className="flex items-center gap-1 px-2 py-0.5 text-xs font-semibold rounded bg-red-700 hover:bg-red-600 text-white disabled:opacity-40 transition"
                  title="Stop/Cancel extraction"
                >
                  <Square className="h-3 w-3" /> Stop
                </button>
                <span className="text-emerald-400 font-bold ml-2">{extractionProgress}%</span>
              </div>
            </div>
            <div className="h-2 w-full rounded-full bg-slate-800 overflow-hidden">
              <div className="h-2 rounded-full bg-emerald-500 transition-all duration-500" style={{ width: `${extractionProgress}%` }} />
            </div>
          </div>

          {extractionData.current_manual_name && (
            <div className="space-y-2 bg-slate-900/40 rounded-lg p-3 border border-emerald-950/40 text-xs">
              <div className="text-emerald-400 font-medium truncate mb-1">
                Active: {extractionData.current_manual_name}
              </div>
              {extractionData.current_manual_pages_total && extractionData.current_manual_pages_total > 0 ? (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-slate-400">
                    <span className="truncate max-w-[80%] italic">
                      {extractionData.detailed_status || 'Initializing page extraction...'}
                    </span>
                    <span className="font-semibold text-emerald-500">
                      {Math.min(100, Math.max(0, Math.round(((extractionData.current_manual_pages_done || 0) / extractionData.current_manual_pages_total) * 100)))}%
                    </span>
                  </div>
                  <div className="h-1 w-full rounded-full bg-slate-800 overflow-hidden">
                    <div 
                      className="h-1 rounded-full bg-emerald-600 transition-all duration-300" 
                      style={{ width: `${Math.min(100, Math.max(0, Math.round(((extractionData.current_manual_pages_done || 0) / extractionData.current_manual_pages_total) * 100)))}%` }} 
                    />
                  </div>
                </div>
              ) : (
                <div className="text-slate-400 italic">
                  {extractionData.detailed_status || 'Initializing page extraction...'}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Missing category gaps */}
      {gaps.length > 0 && (
        <div className="rounded-xl border border-amber-700 bg-amber-900/20 p-4">
          <div className="flex items-center gap-2 mb-2">
            <AlertTriangle className="h-5 w-5 text-amber-400" />
            <h2 className="text-sm font-semibold text-amber-300">Missing Document Categories ({gaps.length})</h2>
          </div>
          <div className="flex flex-wrap gap-2">
            {gaps.map((g) => (
              <span key={g.category} className="rounded-full bg-amber-800/50 px-3 py-1 text-xs text-amber-200">
                {g.category}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Filter + Sort bar */}
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="text"
          value={filterFilename}
          onChange={(e) => setFilterFilename(e.target.value)}
          placeholder="Search filename..."
          className="rounded border border-slate-700 bg-slate-800 px-3 py-1.5 text-sm text-slate-200 placeholder-slate-500 focus:border-sky-500 focus:outline-none"
        />
        <select
          value={filterCategory}
          onChange={(e) => setFilterCategory(e.target.value)}
          className="rounded border border-slate-700 bg-slate-800 px-2 py-1.5 text-sm text-slate-200 focus:border-sky-500 focus:outline-none"
        >
          <option value="">All Categories</option>
          {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <select
          value={filterUseful}
          onChange={(e) => setFilterUseful(e.target.value)}
          className="rounded border border-slate-700 bg-slate-800 px-2 py-1.5 text-sm text-slate-200 focus:border-sky-500 focus:outline-none"
        >
          <option value="">All (Useful)</option>
          <option value="yes">Yes</option>
          <option value="no">No</option>
          <option value="partial">Partial</option>
        </select>
        <select
          value={filterConfidence}
          onChange={(e) => setFilterConfidence(e.target.value)}
          className="rounded border border-slate-700 bg-slate-800 px-2 py-1.5 text-sm text-slate-200 focus:border-sky-500 focus:outline-none"
        >
          <option value="">Any Confidence</option>
          <option value="85">≥85%</option>
          <option value="60">≥60%</option>
          <option value="40">≥40%</option>
        </select>
        <select
          value={filterBatch}
          onChange={(e) => setFilterBatch(e.target.value === 'all' ? 'all' : parseInt(e.target.value))}
          className="rounded border border-slate-700 bg-slate-800 px-2 py-1.5 text-sm text-slate-200 focus:border-sky-500 focus:outline-none"
        >
          <option value="all">All Iterations</option>
          {batchList.map((b) => (
            <option key={b} value={b}>
              Iteration #{b}
            </option>
          ))}
        </select>

        <button
          type="button"
          onClick={() => setFilterUntouchedOnly(!filterUntouchedOnly)}
          className={`flex items-center gap-1.5 rounded border px-2.5 py-1 text-xs font-semibold transition-colors ${
            filterUntouchedOnly
              ? 'border-amber-500 bg-amber-950/60 text-amber-300'
              : 'border-slate-700 bg-slate-800 text-slate-400 hover:text-slate-200'
          }`}
          title="Toggle view to only show untouched manuals in this table"
        >
          <Layers className="h-3 w-3 text-amber-400" />
          <span>Untouched Only ({untouchedData?.total_untouched ?? 0})</span>
        </button>
        <div className="ml-auto flex items-center gap-2 text-xs text-slate-500">
          <span>Sort:</span>
          <select
            value={`${sortBy}:${sortOrder}`}
            onChange={(e) => { const [sb, so] = e.target.value.split(':'); setSortBy(sb); setSortOrder(so) }}
            className="rounded border border-slate-700 bg-slate-800 px-2 py-1.5 text-xs text-slate-200 focus:border-sky-500 focus:outline-none"
          >
            <option value="sequence_number:asc">Upload Sequence (#1 first)</option>
            <option value="sequence_number:desc">Upload Sequence (recent first)</option>
            <option value="filename:asc">Filename A-Z</option>
            <option value="filename:desc">Filename Z-A</option>
            <option value="created_at:desc">Date (newest)</option>
            <option value="created_at:asc">Date (oldest)</option>
            <option value="confidence:desc">Confidence (high)</option>
            <option value="confidence:asc">Confidence (low)</option>
          </select>
        </div>
        {(filterCategory || filterConfidence || filterFilename || filterUseful || filterBatch !== 'all') && (
          <button
            onClick={() => { setFilterCategory(''); setFilterConfidence(''); setFilterFilename(''); setFilterUseful(''); setFilterBatch('all') }}
            className="rounded border border-slate-700 px-2 py-1.5 text-xs text-slate-400 hover:text-slate-200"
          >
            Clear filters
          </button>
        )}
        {/* Completed Manuals Counter Badge */}
        <div
          className="flex items-center gap-2 rounded-lg border border-emerald-600/50 bg-emerald-950/60 px-3 py-1.5 text-xs font-semibold text-emerald-300 shadow-sm"
          title="Manuals where all targeted extraction pages have been successfully extracted"
        >
          <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
          <span>Completed Manuals:</span>
          <span
            style={{ backgroundColor: '#065f46', color: '#ecfdf5', borderColor: '#059669' }}
            className="border text-[11px] font-extrabold px-2 py-0.5 rounded-full"
          >
            {completedManualsCount} / {targetedManualsCount || total || 0}
          </span>
          {targetedManualsCount > 0 && (
            <span className="text-[10px] text-emerald-400/80 font-normal">
              ({Math.round((completedManualsCount / targetedManualsCount) * 100)}%)
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={() => setShowUntouchedModal(true)}
          className="flex items-center gap-2 rounded-lg border border-amber-600/40 bg-amber-950/30 hover:bg-amber-900/40 px-3 py-1.5 text-xs font-semibold text-amber-300 hover:text-amber-200 transition-colors shadow-sm"
          title="View untouched manuals with no single extraction run or 0 extracted pages"
        >
          <Layers className="h-3.5 w-3.5 text-amber-400" />
          <span>Untouched Manuals</span>
          <span className="border text-[10px] font-extrabold px-1.5 py-0.2 rounded-full bg-amber-900/60 border-amber-500/50 text-amber-200">
            {untouchedData?.total_untouched ?? 0}
          </span>
        </button>

        <button
          onClick={() => {
            setModalActiveTab('extracted')
            setShowNoExtractedModal(true)
          }}
          className="flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-800/80 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:text-white hover:bg-slate-750 transition-colors shadow-sm"
          title="View manuals with extracted pages and pending pages"
        >
          <BookOpen className="h-3.5 w-3.5 text-emerald-400" />
          <span>Manual Extraction Pages</span>
          <span
            style={{ backgroundColor: '#d1fae5', color: '#065f46', borderColor: '#a7f3d0' }}
            className="border text-[10px] font-extrabold px-1.5 py-0.2 rounded-full"
          >
            {noExtractedData?.total_extracted_pages || 0} extracted
          </span>
          {(noExtractedData?.total_no_extracted_pages || 0) > 0 && (
            <span
              style={{ backgroundColor: '#fef3c7', color: '#78350f', borderColor: '#fde68a' }}
              className="border text-[10px] font-extrabold px-1.5 py-0.2 rounded-full"
            >
              {noExtractedData?.total_no_extracted_pages} pending
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={async () => {
            try {
              const res = await apiClient.post(`/vessels/${vesselId}/manuals/scan-duplicates`)
              await refetch()
              const flagged = res.data?.flagged ?? 0
              alert(
                flagged > 0
                  ? `Found and flagged ${flagged} duplicate manual(s) across vessels.`
                  : 'No new duplicate manuals found across vessels.'
              )
            } catch {
              alert('Failed to scan for duplicate manuals.')
            }
          }}
          className="flex items-center gap-1.5 rounded-lg border border-amber-600/40 bg-amber-950/30 hover:bg-amber-900/40 px-3 py-1.5 text-xs font-semibold text-amber-300 hover:text-amber-200 transition-colors shadow-sm"
          title="Scan all manuals in this vessel against all other vessels by filename, file hash, and page content"
        >
          <Copy className="h-3.5 w-3.5 text-amber-400" />
          <span>Scan Duplicates</span>
        </button>
      </div>

      {/* Manuals table */}
      <div className="max-h-[65vh] overflow-auto rounded-xl border border-slate-800 bg-slate-900">
        {isLoading ? (
          <div className="py-16 text-center text-slate-500">
            <div className="inline-block h-6 w-6 animate-spin rounded-full border-2 border-emerald-500 border-t-transparent mb-2"></div>
            <div>Loading manuals...</div>
          </div>
        ) : isError ? (
          <div className="py-16 text-center text-rose-400">
            <p className="font-medium">Failed to load manuals</p>
            <p className="text-xs text-slate-400 mt-1">The server may be busy processing background extraction tasks.</p>
            <button
              onClick={() => refetch()}
              className="mt-3 px-3 py-1.5 text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-white rounded-lg border border-slate-700 transition"
            >
              Retry
            </button>
          </div>
        ) : manuals.length === 0 ? (
          <div className="py-16 text-center text-slate-500">No manuals found. Upload files from the Ingestion page.</div>
        ) : (
          <table className="w-full text-sm">
            <thead className="sticky top-0 z-10 bg-slate-900">
              <tr className="border-b border-slate-700 text-left text-xs text-slate-500 uppercase">
                <th className="px-3 py-3">
                  <input
                    type="checkbox"
                    checked={manuals.length > 0 && manuals.every((m) => selectedIds.has(m.id))}
                    onChange={toggleSelectAll}
                    className="rounded border-slate-600"
                  />
                </th>
                <th className="px-3 py-3">{renderSortHeader('Extraction', 'extraction_status')}</th>
                <th className="px-3 py-3">{renderSortHeader('#', 'sequence_number')}</th>
                <th className="px-3 py-3">{renderSortHeader('File Name', 'filename')}</th>
                <th className="px-3 py-3">{renderSortHeader('Size', 'file_size')}</th>
                <th className="px-3 py-3">{renderSortHeader('Category', 'category')}</th>
                <th className="px-3 py-3">{renderSortHeader('Useful', 'useful_for_extraction')}</th>
                <th className="px-3 py-3">Comp. Ref</th>
                <th className="px-3 py-3">Job Ref</th>
                <th className="px-3 py-3">Spare Ref</th>
                <th className="px-3 py-3">Target Model</th>
                <th className="px-3 py-3">Page Status</th>
                <th className="px-3 py-3">{renderSortHeader('Source', 'created_at')}</th>
                <th className="px-3 py-3">{renderSortHeader('Confidence', 'confidence')}</th>
                <th className="px-3 py-3">Comments</th>
                <th className="px-3 py-3">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800">
              {manuals.map((m, mIdx) => {
                const edit = edits[m.id] ?? {}
                const changed = Object.keys(edit).length > 0
                const isSelected = selectedIds.has(m.id)
                const componentExplanationRows = buildExplanationRows(
                  m.page_explanations,
                  (edit.pages_with_components_physical as string | undefined) ?? m.pages_with_components_physical,
                  'components',
                )
                const jobExplanationRows = buildExplanationRows(
                  m.page_explanations,
                  (edit.pages_with_jobs_physical as string | undefined) ?? m.pages_with_jobs_physical,
                  'jobs',
                )
                const spareExplanationRows = buildExplanationRows(
                  m.page_explanations,
                  (edit.pages_with_spares_physical as string | undefined) ?? m.pages_with_spares_physical,
                  'spares',
                )
                return (
                  <tr
                    key={m.id}
                    className={`transition-colors hover:bg-slate-800/50 ${changed ? 'bg-sky-900/10' : ''} ${isSelected ? 'bg-slate-700/30' : ''}`}
                  >
                    <td className="px-3 py-3">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => toggleSelect(m.id)}
                        className="rounded border-slate-600"
                      />
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap">
                      {renderExtractionStatusCell(m, edit)}
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap">
                      <span
                        className="inline-flex items-center justify-center rounded px-2 py-0.5 text-xs font-bold font-mono bg-[#fbeaf0] text-[#4b1528] border border-[#ed93b1] shadow-xs"
                        title={`Manual Sequence #${m.sequence_number ?? mIdx + 1} (Upload Order)`}
                      >
                        #{m.sequence_number ?? mIdx + 1}
                      </span>
                    </td>
                    <td className="px-3 py-3 max-w-xs">
                      <button
                        onClick={async () => {
                          if (loadingManualId) return
                          setLoadingManualId(m.id)
                          const token = useAuthStore.getState().accessToken
                          const base = (apiClient.defaults.baseURL ?? '/api/v1').replace(/\/$/, '')
                          const url = `${base}/vessels/${vesselId}/manuals/${m.id}/view`
                          try {
                            const resp = await fetch(url, {
                              headers: { Authorization: `Bearer ${token}` },
                              signal: AbortSignal.timeout(120_000),
                            })
                            if (!resp.ok) {
                              const errData = await resp.json().catch(() => null)
                              const msg = errData?.detail ?? `Server error ${resp.status}`
                              alert(`Could not open file:\n${msg}`)
                              return
                            }
                            const ct = resp.headers.get('content-type') ?? ''
                            if (ct.includes('application/json')) {
                              // Presigned SAS redirect (Azure/MinIO/R2/S3)
                              const json = await resp.json() as { url: string }
                              window.open(json.url, '_blank')
                            } else {
                              // Binary stream (fallback) — create a blob URL
                              const blob = await resp.blob()
                              const blobUrl = URL.createObjectURL(blob)
                              const win = window.open(blobUrl, '_blank')
                              setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000)
                              if (!win) alert('Please allow popups for this site to view files.')
                            }
                          } catch (err: any) {
                            alert(`Could not open file:\n${err?.message ?? 'Network error'}`)
                          } finally {
                            setLoadingManualId(null)
                          }
                        }}
                        className="flex items-center gap-1.5 text-left hover:text-sky-400 transition-colors group"
                        title="Click to view PDF"
                      >
                        {loadingManualId === m.id ? (
                          <RefreshCw className="h-4 w-4 animate-spin text-sky-500 shrink-0" />
                        ) : (
                          <FileText className="h-4 w-4 text-slate-500 group-hover:text-sky-400 shrink-0" />
                        )}
                        <span className="font-medium text-slate-200 group-hover:text-sky-400 truncate max-w-[200px]">
                          {m.original_filename}
                        </span>
                      </button>
                      {lockedManualIds.has(m.id) && (
                        <span
                          className="inline-flex items-center gap-1 mt-0.5 rounded bg-amber-500/10 border border-amber-500/30 px-1.5 py-0.5 text-[10px] font-medium text-amber-400"
                          title="Page references are locked while extraction runs"
                        >
                          <Lock className="h-2.5 w-2.5" />
                          Page Ref Locked
                        </span>
                      )}
                      {m.is_duplicate && (
                        <span
                          className="inline-flex items-center gap-1 mt-0.5 rounded-full bg-amber-800/50 border border-amber-600/40 px-2 py-0.5 text-[11px] text-amber-300"
                          title={
                            m.duplicate_of_filename
                              ? `Duplicate of "${m.duplicate_of_filename}"${m.duplicate_of_vessel_name ? ` in ${m.duplicate_of_vessel_name}` : ''}`
                              : 'Duplicate manual detected'
                          }
                        >
                          <Copy className="h-3 w-3 shrink-0" />
                          <span className="truncate max-w-[160px]">
                            Duplicate{m.duplicate_of_vessel_name ? ` · ${m.duplicate_of_vessel_name}` : ''}
                          </span>
                          <button
                            type="button"
                            onClick={async (e) => {
                              e.stopPropagation()
                              try {
                                await apiClient.post(`/vessels/${vesselId}/manuals/${m.id}/dismiss-duplicate`)
                                refetch()
                              } catch {
                                // ignore
                              }
                            }}
                            className="ml-0.5 rounded-full p-0.5 hover:bg-amber-700/60 text-amber-200"
                            title="Dismiss duplicate warning"
                          >
                            <X className="h-2.5 w-2.5" />
                          </button>
                        </span>
                      )}
                      {m.sharepoint_path && m.sharepoint_path.startsWith('http') && (
                        <a
                          href={m.sharepoint_path}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 mt-1 rounded-full bg-slate-850 px-2 py-0.5 text-[10px] font-medium text-slate-350 hover:bg-slate-800 hover:text-white transition-colors"
                          title="Open original file in SharePoint"
                        >
                          <ExternalLink className="h-3 w-3 text-sky-400" />
                          SharePoint Original
                        </a>
                      )}
                    </td>
                    <td className="px-3 py-3 text-slate-400 whitespace-nowrap">{formatBytes(m.file_size_bytes)}</td>
                    <td className="px-3 py-3">
                      <select
                        value={edit.category ?? m.category ?? ''}
                        onChange={(e) => handleEdit(m.id, 'category', e.target.value)}
                        className="w-full rounded border border-slate-700 bg-slate-800 px-2 py-1 text-xs text-slate-200 focus:border-sky-500 focus:outline-none"
                      >
                        <option value="">—</option>
                        {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
                      </select>
                    </td>
                    <td className="px-3 py-3">
                      <select
                        value={edit.useful_for_extraction ?? m.useful_for_extraction ?? ''}
                        onChange={(e) => handleEdit(m.id, 'useful_for_extraction', e.target.value)}
                        className="rounded border border-slate-700 bg-slate-800 px-2 py-1 text-xs text-slate-200 focus:border-sky-500 focus:outline-none"
                      >
                        <option value="">—</option>
                        <option value="yes">Yes</option>
                        <option value="partial">Partial</option>
                        <option value="no">No</option>
                      </select>
                    </td>
                    <td className="px-3 py-3">
                      <PageReferenceEditor
                        physicalValue={(edit.pages_with_components_physical as string | undefined) ?? m.pages_with_components_physical}
                        onPhysicalChange={(value) => handleEdit(m.id, 'pages_with_components_physical', value)}
                        explanationRows={componentExplanationRows}
                        physicalPlaceholder=""
                        disabled={lockedManualIds.has(m.id)}
                        lockedTooltip="Page references are locked while extraction is in progress"
                      />
                    </td>
                    <td className="px-3 py-3">
                      <PageReferenceEditor
                        physicalValue={(edit.pages_with_jobs_physical as string | undefined) ?? m.pages_with_jobs_physical}
                        onPhysicalChange={(value) => handleEdit(m.id, 'pages_with_jobs_physical', value)}
                        explanationRows={jobExplanationRows}
                        physicalPlaceholder=""
                        disabled={lockedManualIds.has(m.id)}
                        lockedTooltip="Page references are locked while extraction is in progress"
                      />
                    </td>
                    <td className="px-3 py-3">
                      <PageReferenceEditor
                        physicalValue={(edit.pages_with_spares_physical as string | undefined) ?? m.pages_with_spares_physical}
                        onPhysicalChange={(value) => handleEdit(m.id, 'pages_with_spares_physical', value)}
                        explanationRows={spareExplanationRows}
                        physicalPlaceholder=""
                        disabled={lockedManualIds.has(m.id)}
                        lockedTooltip="Page references are locked while extraction is in progress"
                      />
                    </td>
                    <td className="px-3 py-3">
                      <input
                        type="text"
                        value={(edit.target_model as string | undefined) ?? m.target_model ?? ''}
                        onChange={(e) => handleEdit(m.id, 'target_model', e.target.value)}
                        placeholder="e.g. L3 139LB, LT-55"
                        className="w-28 rounded border border-slate-700 bg-slate-800 px-2 py-1 text-xs text-slate-200 placeholder-slate-500 focus:border-sky-500 focus:outline-none"
                        title="Target model/variant for multi-model pages (e.g. L3 139LB, LT-55)"
                      />
                    </td>
                    <td className="px-3 py-3">
                      <div className="flex items-center gap-1.5">
                        <button
                          onClick={() => setSelectedManualForStatus(m)}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-slate-800 border border-slate-700 px-2 py-1 text-xs text-sky-400 hover:bg-slate-700 hover:text-sky-300 transition-colors"
                          title="View page-by-page processing and extraction status"
                        >
                          <Activity className="h-3.5 w-3.5" />
                          <span>Status</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setSelectedManualForHistory(m)}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-slate-800 border border-slate-700 px-2 py-1 text-xs text-amber-400 hover:bg-slate-700 hover:text-amber-300 transition-colors"
                          title="View page references change history snapshots"
                        >
                          <History className="h-3.5 w-3.5" />
                          <span>History</span>
                        </button>
                      </div>
                    </td>
                    <td className="px-3 py-3">
                      {(() => {
                        const supplyVal = edit.supply_type ?? m.supply_type ?? 'OEM'
                        return (
                          <select
                            value={supplyVal}
                            onChange={(e) => handleEdit(m.id, 'supply_type', e.target.value)}
                            className="rounded border border-slate-700 bg-slate-800 px-2 py-1 text-xs focus:border-sky-500 focus:outline-none"
                            style={{ color: supplyVal === 'yard_supply' ? 'var(--warning-text)' : '#166534' }}
                          >
                            <option value="OEM">OEM</option>
                            <option value="yard_supply">Yard Supply</option>
                          </select>
                        )
                      })()}
                    </td>
                    <td className="px-3 py-3">
                      <ConfidenceBadge value={m.classification_confidence} />
                    </td>
                    <td className="px-3 py-3">
                      <input
                        type="text"
                        value={edit.reviewer_comments ?? m.reviewer_comments ?? ''}
                        onChange={(e) => handleEdit(m.id, 'reviewer_comments', e.target.value)}
                        className="w-28 rounded border border-slate-700 bg-slate-800 px-2 py-1 text-xs text-slate-200 focus:border-sky-500 focus:outline-none"
                        placeholder="Comment..."
                      />
                    </td>
                    <td className="px-3 py-3">
                      <div className="flex items-center gap-1">
                        {changed && (
                          <button
                            onClick={() => saveMutation.mutate({ manualId: m.id, data: edit })}
                            className="rounded bg-sky-600 px-2 py-1 text-xs text-white hover:bg-sky-500"
                            title="Save"
                          >
                            <Save className="h-3 w-3" />
                          </button>
                        )}
                        <button
                          onClick={() => triggerClassificationMutation.mutate(m.id)}
                          className="rounded bg-slate-700 px-2 py-1 text-xs text-slate-300 hover:bg-slate-600"
                          title="Re-classify"
                        >
                          <RefreshCw className="h-3 w-3" />
                        </button>
                        <button
                          onClick={() => {
                            if (window.confirm(`Delete "${m.original_filename}"?`)) {
                              deleteMutation.mutate(m.id)
                            }
                          }}
                          className="rounded bg-red-900/50 px-2 py-1 text-xs text-red-400 hover:bg-red-800"
                          title="Delete"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Pagination controls */}
      {total > 0 && (
        <div className="flex items-center justify-between gap-4 rounded-xl border border-slate-800 bg-slate-900 px-4 py-3 text-sm text-slate-400">
          <span>
            Showing {Math.min((page - 1) * pageSize + 1, total)}–{Math.min(page * pageSize, total)} of {total} manuals
          </span>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={page === 1}
              className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1 text-xs text-slate-300 hover:bg-slate-700 disabled:opacity-40"
            >
              Previous
            </button>
            <span className="text-xs">Page {page} / {Math.ceil(total / pageSize) || 1}</span>
            <button
              onClick={() => setPage((p) => Math.min(Math.ceil(total / pageSize), p + 1))}
              disabled={page >= Math.ceil(total / pageSize)}
              className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1 text-xs text-slate-300 hover:bg-slate-700 disabled:opacity-40"
            >
              Next
            </button>
            <select
              value={pageSize}
              onChange={(e) => setPageSize(Number(e.target.value))}
              className="rounded-lg border border-slate-700 bg-slate-800 px-2 py-1 text-xs text-slate-200 focus:border-sky-500 focus:outline-none"
            >
              <option value={100}>100 / page</option>
              <option value={200}>200 / page</option>
              <option value={500}>500 / page</option>
              <option value={1000}>1000 / page</option>
            </select>
          </div>
        </div>
      )}
      {selectedManualForStatus && (
        <ManualPageStatusModal
          vesselId={vesselId ?? ''}
          manualId={selectedManualForStatus.id}
          manualTitle={selectedManualForStatus.original_filename}
          unsavedComponentsPages={
            (edits[selectedManualForStatus.id]?.pages_with_components_physical as string | undefined) ??
            selectedManualForStatus.pages_with_components_physical
          }
          unsavedJobsPages={
            (edits[selectedManualForStatus.id]?.pages_with_jobs_physical as string | undefined) ??
            selectedManualForStatus.pages_with_jobs_physical
          }
          unsavedSparesPages={
            (edits[selectedManualForStatus.id]?.pages_with_spares_physical as string | undefined) ??
            selectedManualForStatus.pages_with_spares_physical
          }
          onClose={() => setSelectedManualForStatus(null)}
        />
      )}
      {selectedManualForHistory && (
        <PageRefHistoryModal
          vesselId={vesselId ?? ''}
          manualId={selectedManualForHistory.id}
          manualTitle={selectedManualForHistory.original_filename}
          currentComponents={
            (edits[selectedManualForHistory.id]?.pages_with_components as string | undefined) ??
            selectedManualForHistory.pages_with_components
          }
          currentJobs={
            (edits[selectedManualForHistory.id]?.pages_with_jobs as string | undefined) ??
            selectedManualForHistory.pages_with_jobs
          }
          currentSpares={
            (edits[selectedManualForHistory.id]?.pages_with_spares as string | undefined) ??
            selectedManualForHistory.pages_with_spares
          }
          onClose={() => setSelectedManualForHistory(null)}
          onRestored={() => {
            refetch()
          }}
        />
      )}
      {showStatsModal && (
        <ManualsStatsModal
          vesselId={vesselId ?? ''}
          onClose={() => setShowStatsModal(false)}
        />
      )}
      <DeletedManualsModal
        vesselId={vesselId ?? ''}
        isOpen={showDeletedManualsModal}
        onClose={() => setShowDeletedManualsModal(false)}
        onManualRestored={() => {
          refetch()
        }}
      />
      {showUntouchedModal && (
        <UntouchedManualsModal
          isOpen={showUntouchedModal}
          onClose={() => setShowUntouchedModal(false)}
          vesselId={vesselId ?? ''}
          manuals={untouchedData?.manuals ?? []}
          onExtractManuals={handleExtractUntouched}
          onFilterMainTable={() => {
            setFilterUntouchedOnly(true)
          }}
          isExtracting={isExtracting}
          refetch={refetchUntouched}
        />
      )}
      {showNoExtractedModal && (
        <NoExtractedRecordsModal
          isOpen={showNoExtractedModal}
          onClose={() => setShowNoExtractedModal(false)}
          data={noExtractedData || null}
          vesselId={vesselId ?? ''}
          isExtracting={isExtracting}
          onExtractQueued={handleExtractQueuedPages}
          queuedPages={queuedExtractionPages}
          setQueuedPages={setQueuedExtractionPages}
          initialTab={modalActiveTab}
        />
      )}
      {showConfirmModal && (
        <ExtractionConfirmationModal
          isOpen={showConfirmModal}
          onClose={() => setShowConfirmModal(false)}
          manuals={manualsForConfirmModal}
          initialSelectedIds={confirmModalSelectedIds}
          initialExtractionType={confirmModalExtractionType}
          onConfirm={handleConfirmExtraction}
          isExtractAll={confirmModalIsExtractAll}
          isPending={
            extractSelectedMutation.isPending ||
            extractSelectedJobsOnlyMutation.isPending ||
            extractSelectedSparesOnlyMutation.isPending
          }
          noExtractedSummary={noExtractedData?.all_manuals_summary}
          edits={edits}
        />
      )}
    </div>
  )
}

export default ManualReview

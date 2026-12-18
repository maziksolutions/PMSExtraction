import React, { useMemo, useState, useCallback } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { AlertCircle, CheckCircle, Copy, Download, FileDown, ExternalLink, FileSearch, GitMerge, Pencil, Plus, Save, Scissors, Trash2, Upload, XCircle, ArrowUp, ArrowDown } from 'lucide-react'
import apiClient from '@/api/client'
import { SearchableSelect } from '@/components/SearchableSelect'
import ManualPagePreview from '@/components/manuals/ManualPagePreview'
import SnipExtractJobsModal from '@/components/jobs/SnipExtractJobsModal'
import { FilterableDropdown } from '@/components/common/FilterableDropdown'
import { ExportProgressModal } from '@/components/common/ExportProgressModal'

interface ComponentOption {
  id: string
  component_name: string
  component_code?: string | null
  group1: string
  main_machinery: string
  qc_status?: string
  source_manual_id?: string | null
  pdf_reference?: string | null
}

interface RankOption {
  id: string
  rank_name: string
}

interface Job {
  id: string
  job_name: string
  job_code: string | null
  component_id: string | null
  component_name?: string | null
  component_code?: string | null
  component_maker?: string | null
  component_model?: string | null
  job_description: string | null
  safety_precaution?: string | null
  tools_required?: string | null
  frequency: number | null
  frequency_type: string | null
  verifying_rank?: string | null
  initial_due?: number | null
  initial_frequency_type?: string | null
  performing_rank: string | null
  cms_id: string | null
  is_critical: boolean
  confidence_score: number | null
  qc_status: string
  is_unmapped: boolean
  source_manual_id: string | null
  source_manual_name?: string | null
  page_reference: number | null
  source_page_number: number | null
  pdf_reference: string | null
  source_reference?: string | null
  source_kinds?: string[]
  source_summary?: string | null
  remarks?: string | null
}

type JobForm = {
  job_name: string
  job_code: string
  component_id: string
  job_description: string
  safety_precaution: string
  tools_required: string
  performing_rank: string
  verifying_rank: string
  frequency: string
  frequency_type: string
  initial_due: string
  initial_frequency_type: string
  cms_id: string
  is_critical: boolean
  qc_status: string
  pdf_reference: string
  page_reference: string
  remarks: string
}

type InlineJobEdit = Partial<{
  job_name: string
  component_id: string
  job_code: string
  performing_rank: string
  verifying_rank: string
  frequency: string
  frequency_type: string
  cms_id: string
  qc_status: string
  is_critical: boolean
  remarks: string
}>

type BatchJobFields = {
  component_id?: string
  performing_rank?: string
  verifying_rank?: string
  frequency?: string
  frequency_type?: string
  cms_id?: string
  qc_status?: string
  is_critical?: string
  remarks?: string
}

function RankSelect({
  value,
  options,
  onChange,
  placeholder,
  className,
}: {
  value: string
  options: RankOption[]
  onChange: (value: string) => void
  placeholder: string
  className: string
}) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} className={className}>
      <option value="">{placeholder}</option>
      {options.map((option) => (
        <option key={option.id} value={option.rank_name}>
          {option.rank_name}
        </option>
      ))}
    </select>
  )
}

const QC_COLORS: Record<string, string> = {
  pending: 'bg-slate-600 text-slate-200',
  accepted: 'bg-green-700 text-green-100',
  rejected: 'bg-red-700 text-red-100',
  modified: 'bg-blue-700 text-blue-100',
}

const FREQUENCY_OPTIONS = ['daily', 'weekly', 'monthly', 'yearly', 'hourly']
const FREQUENCY_FILTER_OPTIONS = [
  { label: 'Daily', type: 'daily', value: 1 },
  { label: 'Weekly', type: 'weekly', value: 1 },
  { label: 'Monthly', type: 'monthly', value: 1 },
  { label: '3 Monthly', type: 'monthly', value: 3 },
  { label: '6 Monthly', type: 'monthly', value: 6 },
  { label: '12 Monthly', type: 'monthly', value: 12 },
  { label: '24 Monthly', type: 'monthly', value: 24 },
  { label: '36 Monthly', type: 'monthly', value: 36 },
  { label: '60 Monthly', type: 'monthly', value: 60 },
  { label: 'Yearly', type: 'yearly', value: 1 },
  { label: '2 Yearly', type: 'yearly', value: 2 },
  { label: '5 Yearly', type: 'yearly', value: 5 },
  { label: '125 Hours', type: 'hourly', value: 125 },
  { label: '250 Hours', type: 'hourly', value: 250 },
  { label: '500 Hours', type: 'hourly', value: 500 },
  { label: '1000 Hours', type: 'hourly', value: 1000 },
  { label: '2000 Hours', type: 'hourly', value: 2000 },
  { label: '4000 Hours', type: 'hourly', value: 4000 },
  { label: '8000 Hours', type: 'hourly', value: 8000 },
]
const PAGE_SIZE_OPTIONS = [25, 50, 100, 200]
const SORT_OPTIONS = [
  { value: 'job_name', label: 'Job Name' },
  { value: 'component', label: 'Component' },
  { value: 'job_code', label: 'Code' },
  { value: 'frequency', label: 'Frequency' },
  { value: 'frequency_type', label: 'Frequency Type' },
  { value: 'criticality', label: 'Criticality' },
  { value: 'qc_status', label: 'QC Status' },
  { value: 'confidence', label: 'Confidence' },
  { value: 'source_reference', label: 'Source Reference' },
  { value: 'page_reference', label: 'Page Reference' },
  { value: 'created_at', label: 'Created At' },
]

const SOURCE_FILTER_OPTIONS = [
  { value: '', label: 'All Sources' },
  { value: 'instruction_manual', label: 'Instruction Manual' },
  { value: 'standard_library', label: 'Standard Library' },
  { value: 'critical_library', label: 'Critical Jobs Library' },
  { value: 'cms_file', label: 'CMS File' },
]

function getApiErrorMessage(error: unknown): string {
  const maybeError = error as { response?: { data?: { detail?: unknown } }; message?: string }
  const detail = maybeError?.response?.data?.detail
  if (typeof detail === 'string' && detail.trim()) return detail
  return maybeError?.message ?? 'Request failed.'
}

function parseLowestFrequency(val: string | number | null | undefined): number | null {
  if (val === null || val === undefined || val === '') return null
  if (typeof val === 'number') return isNaN(val) ? null : val
  const str = String(val).trim()
  const rangeMatch = str.match(/(\d+)\s*(?:[-~–—/]|to)\s*(\d+)/i)
  if (rangeMatch) {
    const n1 = parseInt(rangeMatch[1], 10)
    const n2 = parseInt(rangeMatch[2], 10)
    return Math.min(n1, n2)
  }
  const singleMatch = str.match(/\b\d+\b/)
  if (singleMatch) {
    const n = parseInt(singleMatch[0], 10)
    return isNaN(n) ? null : n
  }
  return null
}

function buildJobPayload(edit: InlineJobEdit | BatchJobFields): Record<string, unknown> {
  const payload: Record<string, unknown> = {}
  if ('job_name' in edit) payload.job_name = edit.job_name ?? ''
  if ('component_id' in edit) payload.component_id = edit.component_id ? edit.component_id : null
  if ('job_code' in edit) payload.job_code = edit.job_code ? edit.job_code : null
  if ('performing_rank' in edit) payload.performing_rank = edit.performing_rank ? edit.performing_rank : null
  if ('verifying_rank' in edit) payload.verifying_rank = edit.verifying_rank ? edit.verifying_rank : null
  if ('frequency' in edit) payload.frequency = parseLowestFrequency(edit.frequency)
  if ('frequency_type' in edit) payload.frequency_type = edit.frequency_type ? edit.frequency_type : null
  if ('cms_id' in edit) payload.cms_id = edit.cms_id ? edit.cms_id : null
  if ('remarks' in edit) payload.remarks = edit.remarks ? edit.remarks : null
  if ('qc_status' in edit && edit.qc_status) payload.qc_status = edit.qc_status
  if ('is_critical' in edit) {
    payload.is_critical =
      typeof edit.is_critical === 'string'
        ? edit.is_critical === 'true'
        : Boolean(edit.is_critical)
  }
  return payload
}

function toForm(initial?: Partial<Job>): JobForm {
  return {
    job_name: initial?.job_name ?? '',
    job_code: initial?.job_code ?? '',
    component_id: initial?.component_id ?? '',
    job_description: initial?.job_description ?? '',
    safety_precaution: initial?.safety_precaution ?? '',
    tools_required: initial?.tools_required ?? '',
    performing_rank: initial?.performing_rank ?? '',
    verifying_rank: initial?.verifying_rank ?? '',
    frequency: initial?.frequency != null ? String(initial.frequency) : '',
    frequency_type: initial?.frequency_type ?? '',
    initial_due: initial?.initial_due != null ? String(initial.initial_due) : '',
    initial_frequency_type: initial?.initial_frequency_type ?? '',
    cms_id: initial?.cms_id ?? '',
    is_critical: Boolean(initial?.is_critical),
    qc_status: initial?.qc_status ?? 'pending',
    pdf_reference: initial?.pdf_reference ?? '',
    page_reference: initial?.page_reference != null ? String(initial.page_reference) : '',
    remarks: initial?.remarks ?? '',
  }
}

function extractPageAndSourceRef(
  description: string | null | undefined,
  currentPdf: string | null | undefined,
  defaultPage: number | null,
  defaultSource: string | null,
): { page: number | null; source: string | null } {
  if (!description) {
    return { page: defaultPage, source: defaultSource }
  }
  const footerMatch = description.match(/(?:^|\n)(?:\/\*-?\s*|[-#*•]\s*)?Source\s+References?(?:\s*:)?([\s\S]*)$/i)
  const hasExplicitHeader = Boolean(footerMatch)
  const textToScan = footerMatch ? footerMatch[1] : description
  const entries: string[] = []
  let foundPage: number | null = null

  const normalizePageSpec = (raw: string) => raw.replace(/–/g, '-').replace(/\s+/g, '')

  for (const line of textToScan.split('\n')) {
    let clean = line.replace(/^(?:\/\*-?\s*|[-*•]\s*)+/, '').trim()
    if (!clean) continue
    if (/^Source\s+References?/i.test(clean)) {
      clean = clean.replace(/^Source\s+References?(?:\s*:)?\s*/i, '').trim()
      if (!clean) continue
    }
    const fullMatch =
      clean.match(/^(.+?)\s*\(\s*(?:pp?\.?|pages?)\s*(\d+(?:\s*[-–,]\s*\d+)*)\s*\)$/i) ||
      clean.match(/^(.+?)\s*\(\s*(\d+(?:\s*[-–,]\s*\d+)*)\s*\)$/) ||
      clean.match(/^(.+?)\s+(?:pp?\.?|pages?)\s*(\d+(?:\s*[-–,]\s*\d+)*)$/i)
    if (fullMatch) {
      const pageSpec = normalizePageSpec(fullMatch[2])
      const firstNum = pageSpec.match(/\d+/)
      entries.push(`${fullMatch[1].trim()} (p.${pageSpec})`)
      if (foundPage === null && firstNum) {
        foundPage = parseInt(firstNum[0], 10)
      }
      continue
    }
    const pageOnlyMatch = clean.match(/^\(?\s*(?:pp?\.?|pages?)?\s*(\d+(?:\s*[-–,]\s*\d+)*)\s*\)?$/i)
    if (pageOnlyMatch) {
      const pageSpec = normalizePageSpec(pageOnlyMatch[1])
      const firstNum = pageSpec.match(/\d+/)
      if (currentPdf) {
        entries.push(`${currentPdf.trim()} (p.${pageSpec})`)
      } else if (hasExplicitHeader) {
        entries.push(`p.${pageSpec}`)
      }
      if (foundPage === null && firstNum) {
        foundPage = parseInt(firstNum[0], 10)
      }
      continue
    }
    if (hasExplicitHeader) {
      entries.push(clean)
    }
  }

  if (entries.length > 0) {
    return {
      page: foundPage ?? defaultPage,
      source: entries.join('; '),
    }
  }
  if (hasExplicitHeader) {
    return { page: defaultPage, source: null }
  }
  return { page: defaultPage, source: defaultSource }
}

function JobEditor({
  title,
  submitLabel,
  initial,
  components,
  rankOptions,
  sourceFiles = [],
  isPending,
  onSubmit,
  onCancel,
  onSplit,
  openManualInNewTab,
  onPdfReferenceChange,
}: {
  title: string
  submitLabel: string
  initial?: Partial<Job>
  components: ComponentOption[]
  rankOptions: RankOption[]
  sourceFiles?: string[]
  isPending: boolean
  onSubmit: (payload: Record<string, unknown>) => void
  onCancel?: () => void
  onSplit?: () => void
  openManualInNewTab?: (
    manualId: string | null | undefined,
    name: string | null | undefined,
    pages: string | number | null | undefined
  ) => void
  onPdfReferenceChange?: (pdfRef: string) => void
}) {
  const [form, setForm] = useState<JobForm>(() => toForm(initial))
  const initialId = initial?.id
  React.useEffect(() => {
    setForm(toForm(initial))
  }, [initialId])
  const set = (key: keyof JobForm, value: string | boolean) => setForm((p) => ({ ...p, [key]: value }))

  // Prioritize components matching the selected PDF reference while keeping all Library/vessel components selectable
  const filteredComponents = useMemo(() => {
    if (!form.pdf_reference) {
      return components
    }
    const selectedPdf = form.pdf_reference.toLowerCase().trim()
    const matched: ComponentOption[] = []
    const others: ComponentOption[] = []
    for (const c of components) {
      if (c.pdf_reference && c.pdf_reference.toLowerCase().trim() === selectedPdf) {
        matched.push(c)
      } else {
        others.push(c)
      }
    }
    return [...matched, ...others]
  }, [components, form.pdf_reference])

  const componentFormOptions = useMemo(() => {
    const opts = [{ value: '', label: 'Unmapped' }]
    filteredComponents.forEach((c) => {
      const codePrefix = c.component_code ? `[${c.component_code}] ` : ''
      opts.push({
        value: c.id,
        label: `${codePrefix}${c.component_name} (${c.group1 || ''} / ${c.main_machinery || ''})`
      })
    })
    return opts
  }, [filteredComponents])

  const selectedComponentCode = useMemo(() => {
    if (!form.component_id) return ''
    const matched = components.find((c) => c.id === form.component_id)
    if (matched?.component_code) return matched.component_code
    if (form.component_id === (initial?.component_id ?? '')) {
      return initial?.component_code ?? ''
    }
    return ''
  }, [components, form.component_id, initial?.component_id, initial?.component_code])

  React.useEffect(() => {
    const channel = new BroadcastChannel('job-editor-channel')
    channel.onmessage = (event) => {
      if (event.data && event.data.type === 'PUSH_TEXT') {
        const fieldName = event.data.field as string
        const text = event.data.text as string
        if (fieldName === 'job_description' || fieldName === 'safety_precaution' || fieldName === 'tools_required') {
          const field = fieldName as keyof JobForm
          setForm((prev) => {
            const currentValue = prev[field] || ''
            const newValue = currentValue ? `${currentValue}\n\n${text}` : text
            return {
              ...prev,
              [field]: newValue,
            }
          })
        }
      }
    }
    return () => {
      channel.close()
    }
  }, [])

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between border-b border-slate-800 pb-4">
        <h3 className="text-base font-semibold text-white">{title}</h3>
        <div className="flex items-center gap-2">
          {initial?.source_manual_id && openManualInNewTab && (
            <button
              onClick={() => {
                const pageRef = initial.source_page_number ?? initial.page_reference
                openManualInNewTab(
                  initial.source_manual_id,
                  initial.source_manual_name || initial.pdf_reference,
                  pageRef
                )
              }}
              type="button"
              className="flex items-center gap-1.5 rounded-lg border border-sky-700 px-3 py-1.5 text-xs text-sky-300 hover:bg-slate-800"
              title="Open manual in a new tab for snipping text"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              <span>Open PDF for Snipping</span>
            </button>
          )}
          {onSplit && (
            <button
              onClick={onSplit}
              className="rounded-lg border border-sky-700 px-3 py-1.5 text-xs text-sky-300 hover:bg-slate-800"
            >
              Split To New
            </button>
          )}
          {onCancel && (
            <button
              onClick={onCancel}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white transition-colors"
              title="Close editor"
            >
              <XCircle className="h-5 w-5" />
            </button>
          )}
        </div>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <div className="md:col-span-2">
          <label className="mb-1 block text-xs text-slate-400">Job Name</label>
          <input value={form.job_name} onChange={(e) => set('job_name', e.target.value)} className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none" />
        </div>
        <div>
          <label className="mb-1 block text-xs text-slate-400">PDF Reference (Source File)</label>
          <select
            value={form.pdf_reference}
            onChange={(e) => {
              set('pdf_reference', e.target.value)
              onPdfReferenceChange?.(e.target.value)
            }}
            className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
          >
            <option value="">Select PDF Reference</option>
            {sourceFiles.map((file) => (
              <option key={file} value={file}>{file}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-xs text-slate-400">PDF Page Number</label>
          <input
            type="number"
            min={1}
            value={form.page_reference}
            onChange={(e) => set('page_reference', e.target.value)}
            placeholder="e.g. 15"
            className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs text-slate-400">Component</label>
          <FilterableDropdown
            value={form.component_id}
            onChange={(val) => set('component_id', val)}
            options={componentFormOptions}
            placeholder="Unmapped"
            className="px-3 py-2 text-sm text-white bg-slate-800 border-slate-700"
            menuWidthClassName="w-full sm:w-[400px]"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs text-slate-400">Ship Component Code</label>
          <input
            type="text"
            value={selectedComponentCode || '-'}
            readOnly
            className="w-full rounded-lg border border-slate-700/70 bg-slate-900/70 px-3 py-2 font-mono text-sm text-sky-300 focus:outline-none cursor-default"
            title="Derived from Component Structure Library"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs text-slate-400">Job Code</label>
          <input value={form.job_code} onChange={(e) => set('job_code', e.target.value)} className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none" />
        </div>
        <div>
          <label className="mb-1 block text-xs text-slate-400">Frequency</label>
          <input value={form.frequency} onChange={(e) => set('frequency', e.target.value)} className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none" />
        </div>
        <div>
          <label className="mb-1 block text-xs text-slate-400">Frequency Type</label>
          <select value={form.frequency_type} onChange={(e) => set('frequency_type', e.target.value)} className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none">
            <option value="">Select</option>
            {FREQUENCY_OPTIONS.map((option) => <option key={option} value={option}>{option.replace('_', ' ')}</option>)}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-xs text-slate-400">Performing Rank</label>
          <RankSelect
            value={form.performing_rank}
            options={rankOptions}
            onChange={(value) => set('performing_rank', value)}
            placeholder="Select rank"
            className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs text-slate-400">Verifying Rank</label>
          <RankSelect
            value={form.verifying_rank}
            options={rankOptions}
            onChange={(value) => set('verifying_rank', value)}
            placeholder="Select rank"
            className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs text-slate-400">Initial Due</label>
          <input value={form.initial_due} onChange={(e) => set('initial_due', e.target.value)} className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none" />
        </div>
        <div>
          <label className="mb-1 block text-xs text-slate-400">Initial Frequency Type</label>
          <select value={form.initial_frequency_type} onChange={(e) => set('initial_frequency_type', e.target.value)} className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none">
            <option value="">Select</option>
            {FREQUENCY_OPTIONS.map((option) => <option key={option} value={option}>{option.replace('_', ' ')}</option>)}
          </select>
        </div>
        <div className="md:col-span-2">
          <label className="mb-1 block text-xs text-slate-400">Job Procedure</label>
          <textarea value={form.job_description} onChange={(e) => set('job_description', e.target.value)} rows={5} className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none" />
        </div>
        <div className="md:col-span-2">
          <label className="mb-1 block text-xs text-slate-400">Safety Precaution</label>
          <textarea value={form.safety_precaution} onChange={(e) => set('safety_precaution', e.target.value)} rows={3} className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none" />
        </div>
        <div className="md:col-span-2">
          <label className="mb-1 block text-xs text-slate-400">Tools Required</label>
          <input value={form.tools_required} onChange={(e) => set('tools_required', e.target.value)} className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none" />
        </div>
        <div>
          <label className="mb-1 block text-xs text-slate-400">CMS ID</label>
          <input value={form.cms_id} onChange={(e) => set('cms_id', e.target.value)} className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none" />
        </div>
        <div>
          <label className="mb-1 block text-xs text-slate-400">Criticality</label>
          <select value={form.is_critical ? 'true' : 'false'} onChange={(e) => set('is_critical', e.target.value === 'true')} className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none">
            <option value="false">Non-Critical</option>
            <option value="true">Critical</option>
          </select>
        </div>
        <div>
          <label className="mb-1 block text-xs text-slate-400">QC Status</label>
          <select value={form.qc_status} onChange={(e) => set('qc_status', e.target.value)} className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none">
            <option value="pending">Pending</option>
            <option value="accepted">Accepted</option>
            <option value="modified">Modified</option>
            <option value="rejected">Rejected</option>
          </select>
        </div>
        <div className="md:col-span-2">
          <label className="mb-1 block text-xs text-slate-400">Remarks</label>
          <textarea value={form.remarks} onChange={(e) => set('remarks', e.target.value)} rows={2} placeholder="Remarks (e.g., manual extraction needed)" className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none" />
        </div>
      </div>
      <div className="flex items-center justify-end gap-3 border-t border-slate-700 pt-4">
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg border border-slate-700 px-4 py-2 text-sm font-medium text-slate-300 hover:bg-slate-800 hover:text-white transition-colors"
          >
            Cancel
          </button>
        )}
        <button
          onClick={() => {
            const trimmedPage = form.page_reference.trim()
            const parsedPage = trimmedPage ? parseInt(trimmedPage, 10) : null
            const explicitPage = parsedPage !== null && !Number.isNaN(parsedPage) ? parsedPage : null
            const refData = extractPageAndSourceRef(
              form.job_description,
              form.pdf_reference || initial?.pdf_reference,
              explicitPage ?? initial?.page_reference ?? null,
              initial?.source_reference ?? null,
            )
            const finalPage = explicitPage ?? refData.page
            const finalSource =
              refData.source ||
              (finalPage !== null && form.pdf_reference ? `${form.pdf_reference.trim()} (p.${finalPage})` : null)
            onSubmit({
              job_name: form.job_name,
              job_code: form.job_code || null,
              component_id: form.component_id || null,
              job_description: form.job_description || null,
              safety_precaution: form.safety_precaution || null,
              tools_required: form.tools_required || null,
              performing_rank: form.performing_rank || null,
              verifying_rank: form.verifying_rank || null,
              frequency: parseLowestFrequency(form.frequency),
              frequency_type: form.frequency_type || null,
              initial_due: parseLowestFrequency(form.initial_due),
              initial_frequency_type: form.initial_frequency_type || null,
              cms_id: form.cms_id || null,
              is_critical: form.is_critical,
              qc_status: form.qc_status,
              page_reference: finalPage,
              pdf_reference: form.pdf_reference || null,
              source_reference: finalSource,
              source_manual_id: form.pdf_reference === initial?.pdf_reference ? (initial?.source_manual_id ?? null) : null,
              remarks: form.remarks || null,
            })
          }}
          disabled={!form.job_name || isPending}
          className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-500 disabled:opacity-50"
        >
          {submitLabel}
        </button>
      </div>
    </div>
  )
}

const JobsReview: React.FC = () => {
  const { vesselId } = useParams<{ vesselId: string }>()
  const [searchParams, setSearchParams] = useSearchParams()
  const queryClient = useQueryClient()
  const [filterQC, setFilterQC] = useState('')
  const [filterCritical, setFilterCritical] = useState('')
  const [filterSourceFile, setFilterSourceFile] = useState('')
  const [filterUnmapped, setFilterUnmapped] = useState(false)
  const [filterFreqType, setFilterFreqType] = useState('')
  const [filterFreqValue, setFilterFreqValue] = useState('')
  const [filterNoCMS, setFilterNoCMS] = useState(false)
  const [filterSourceKind, setFilterSourceKind] = useState(searchParams.get('source_kind') ?? '')
  const [filterJobIds, setFilterJobIds] = useState(searchParams.get('job_ids') ?? '')
  const normalizedJobIds = useMemo(() => {
    if (!filterJobIds) return ''
    const unique = Array.from(new Set(filterJobIds.split(',').map((id) => id.trim()).filter(Boolean)))
    return unique.join(',')
  }, [filterJobIds])
  const [search, setSearch] = useState('')
  const [sortBy, setSortBy] = useState('job_name')
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('asc')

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

  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(100)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [selectedJob, setSelectedJob] = useState<Job | null>(null)
  const [editingJob, setEditingJob] = useState<Job | null>(null)
  const [createDraft, setCreateDraft] = useState<Partial<Job> | null>(null)
  const [editorPdfRef, setEditorPdfRef] = useState<string>('')

  React.useEffect(() => {
    setEditorPdfRef(editingJob?.pdf_reference ?? createDraft?.pdf_reference ?? '')
  }, [editingJob, createDraft])
  const [actionMessage, setActionMessage] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [edits, setEdits] = useState<Record<string, InlineJobEdit>>({})
  const [showBatchPanel, setShowBatchPanel] = useState(false)
  const [batchFields, setBatchFields] = useState<BatchJobFields>({})
  const [showSnipModal, setShowSnipModal] = useState(false)
  const fileInputRef = React.useRef<HTMLInputElement>(null)

  const handleExcelImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    const formData = new FormData()
    formData.append('file', file)
    setActionError(null)
    setActionMessage('Uploading and parsing jobs baseline...')
    try {
      const res = await apiClient.post(`/vessels/${vesselId}/jobs/import-excel`, formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
        timeout: 120_000,
      })
      setActionMessage(`Imported ${res.data.imported} jobs (${res.data.skipped} skipped).`)
      queryClient.invalidateQueries({ queryKey: ['jobs', vesselId] })
    } catch (err: any) {
      setActionError(`Import failed: ${err?.response?.data?.detail ?? err?.message}`)
      setActionMessage(null)
    }
    e.target.value = ''
  }

  const openManualInNewTab = (
    manualId: string | null | undefined,
    name: string | null | undefined,
    pages: string | number | null | undefined
  ) => {
    if (!manualId) return
    const pagesStr = pages == null ? '' : String(pages)
    const nameStr = name || ''
    const url = `/vessels/${vesselId}/manual-preview/${manualId}?name=${encodeURIComponent(nameStr)}&pages=${encodeURIComponent(pagesStr)}&mode=snip`
    window.open(url, '_blank')
  }

  const { data, isLoading } = useQuery({
    queryKey: ['jobs', vesselId, filterQC, filterCritical, filterSourceFile, filterUnmapped, filterFreqType, filterFreqValue, filterNoCMS, filterSourceKind, filterJobIds, search, sortBy, sortOrder, page, pageSize],
    queryFn: () => {
      const params: Record<string, string> = {}
      if (filterQC) params.qc_status = filterQC
      if (filterCritical) params.is_critical = filterCritical
      if (filterSourceFile) params.pdf_reference = filterSourceFile
      if (filterUnmapped) params.is_unmapped = 'true'
      if (filterFreqType) params.frequency_type = filterFreqType
      if (filterFreqValue) params.frequency = filterFreqValue
      if (filterSourceKind && !normalizedJobIds) params.source_kind = filterSourceKind
      if (normalizedJobIds) params.job_ids = normalizedJobIds
      if (search) params.search = search
      params.sort_by = sortBy
      params.sort_order = sortOrder
      params.page = String(page)
      params.page_size = String(pageSize)
      return apiClient.get(`/vessels/${vesselId}/jobs`, { params, timeout: 120_000 }).then((r) => r.data)
    },
    enabled: !!vesselId,
  })

  const sourceFilesQuery = useQuery({
    queryKey: ['job-source-files', vesselId],
    queryFn: () => apiClient.get(`/vessels/${vesselId}/jobs/source-files`).then((r) => r.data.items as string[]),
    enabled: !!vesselId,
  })

  const manualsQuery = useQuery({
    queryKey: ['job-manuals-lookup', vesselId],
    queryFn: () => apiClient.get(`/vessels/${vesselId}/manuals`, { params: { page: 1, page_size: 500 } }).then((r) => r.data),
    enabled: !!vesselId,
  })

  const manualByFilename = useMemo(() => {
    const map = new Map<string, { id: string; original_filename: string }>()
    const items = (manualsQuery.data?.items ?? []) as Array<{ id: string; original_filename: string }>
    items.forEach((m) => {
      if (m.original_filename) {
        map.set(m.original_filename.trim().toLowerCase(), m)
      }
    })
    return map
  }, [manualsQuery.data?.items])

  const frequenciesQuery = useQuery({
    queryKey: ['job-frequencies', vesselId],
    queryFn: () => apiClient.get(`/vessels/${vesselId}/jobs/frequencies`).then((r) => r.data.items as { frequency: number | null, frequency_type: string }[]),
    enabled: !!vesselId,
  })

  const componentOptionsQuery = useQuery({
    queryKey: ['job-components', vesselId],
    queryFn: () => apiClient.get(`/vessels/${vesselId}/components`, { params: { page_size: 10000, is_unmapped: 'false' } }).then((r) => r.data),
    enabled: !!vesselId,
  })

  const rankOptionsQuery = useQuery({
    queryKey: ['job-ranks'],
    queryFn: () => apiClient.get('/job-ranks', { params: { page: 1, page_size: 1000, sort_by: 'rank_name', sort_order: 'asc' } }).then((r) => r.data),
  })
  const rankOptions: RankOption[] = rankOptionsQuery.data?.items ?? []

  const refreshJobs = useCallback(() => {
    queryClient.invalidateQueries({ queryKey: ['jobs', vesselId] })
  }, [queryClient, vesselId])

  const setEdit = useCallback((id: string, key: keyof InlineJobEdit, value: string | boolean) => {
    setEdits((prev) => ({
      ...prev,
      [id]: {
        ...(prev[id] ?? {}),
        [key]: value,
      },
    }))
  }, [])

  const bulkAcceptMutation = useMutation({
    mutationFn: (ids: string[]) => apiClient.post(`/vessels/${vesselId}/jobs/bulk-accept`, { ids }).then((r) => r.data),
    onSuccess: () => {
      refreshJobs()
      setSelectedIds(new Set())
      setActionError(null)
      setActionMessage('Selected jobs were accepted.')
    },
    onError: (error: unknown) => setActionError(getApiErrorMessage(error)),
  })

  const bulkRejectMutation = useMutation({
    mutationFn: (ids: string[]) => apiClient.post(`/vessels/${vesselId}/jobs/bulk-reject`, { ids }).then((r) => r.data),
    onSuccess: () => {
      refreshJobs()
      setSelectedIds(new Set())
      setEditingJob(null)
      setActionError(null)
      setActionMessage('Selected jobs were rejected.')
    },
    onError: (error: unknown) => setActionError(getApiErrorMessage(error)),
  })

  const bulkDeleteMutation = useMutation({
    mutationFn: (ids: string[]) => apiClient.post(`/vessels/${vesselId}/jobs/bulk-delete`, { ids }).then((r) => r.data),
    onSuccess: () => {
      refreshJobs()
      setSelectedIds(new Set())
      setEditingJob(null)
      setActionError(null)
      setActionMessage('Selected jobs were deleted.')
    },
    onError: (error: unknown) => setActionError(getApiErrorMessage(error)),
  })

  const mergeJobsMutation = useMutation({
    mutationFn: ({ ids, targetId }: { ids: string[]; targetId?: string }) =>
      apiClient.post(`/vessels/${vesselId}/jobs/merge`, { ids, target_id: targetId }).then((r) => r.data),
    onSuccess: (job) => {
      refreshJobs()
      setSelectedIds(new Set([job.id]))
      setSelectedJob(job)
      setEditingJob(job)
      setCreateDraft(null)
      setActionError(null)
      setActionMessage('Selected jobs were merged.')
    },
    onError: (error: unknown) => setActionError(`Merge failed: ${getApiErrorMessage(error)}`),
  })

  const saveJobMutation = useMutation({
    mutationFn: ({ id, payload }: { id: string; payload: Record<string, unknown> }) =>
      apiClient.patch(`/vessels/${vesselId}/jobs/${id}`, payload).then((r) => r.data),
    onSuccess: (job) => {
      refreshJobs()
      setSelectedJob(job)
      setEditingJob(null)
      setActionError(null)
      setActionMessage('Job changes were saved.')
    },
    onError: (error: unknown) => setActionError(getApiErrorMessage(error)),
  })

  const createJobMutation = useMutation({
    mutationFn: (payload: Record<string, unknown>) => apiClient.post(`/vessels/${vesselId}/jobs`, payload).then((r) => r.data),
    onSuccess: (job) => {
      refreshJobs()
      setSelectedJob(job)
      setEditingJob(null)
      setCreateDraft(null)
      setActionError(null)
      setActionMessage('New job was created.')
    },
    onError: (error: unknown) => setActionError(getApiErrorMessage(error)),
  })

  const saveInlineEditsMutation = useMutation({
    mutationFn: async (nextEdits: Record<string, InlineJobEdit>) => {
      const entries = Object.entries(nextEdits).filter(([, value]) => Object.keys(value).length > 0)
      await Promise.all(
        entries.map(([id, value]) =>
          apiClient.patch(`/vessels/${vesselId}/jobs/${id}`, buildJobPayload(value))
        )
      )
    },
    onSuccess: () => {
      refreshJobs()
      setEdits({})
      setActionError(null)
      setActionMessage('Inline job edits were saved.')
    },
    onError: (error: unknown) => setActionError(getApiErrorMessage(error)),
  })

  const bulkUpdateMutation = useMutation({
    mutationFn: ({ ids, updates }: { ids: string[]; updates: BatchJobFields }) =>
      apiClient.post(`/vessels/${vesselId}/jobs/bulk-update`, { ids, updates: buildJobPayload(updates) }).then((r) => r.data),
    onSuccess: () => {
      refreshJobs()
      setShowBatchPanel(false)
      setBatchFields({})
      setSelectedIds(new Set())
      setActionError(null)
      setActionMessage('Selected jobs were updated.')
    },
    onError: (error: unknown) => setActionError(getApiErrorMessage(error)),
  })

  const addCriticalJobsMutation = useMutation({
    mutationFn: () =>
      apiClient.post(`/vessels/${vesselId}/standard-jobs/add-critical-jobs`).then((r) => r.data),
    onSuccess: (result) => {
      refreshJobs()
      queryClient.invalidateQueries({ queryKey: ['std-job-matches', vesselId] })
      setActionError(null)
      setActionMessage(
        `Critical jobs sync completed. Added ${result.added ?? 0}, updated ${result.updated ?? 0}, skipped ${result.skipped ?? 0}.`
      )
    },
    onError: (error: unknown) => setActionError(getApiErrorMessage(error)),
  })

  const undoCriticalJobsMutation = useMutation({
    mutationFn: () =>
      apiClient.post(`/vessels/${vesselId}/standard-jobs/remove-critical-jobs`).then((r) => r.data),
    onSuccess: (result) => {
      refreshJobs()
      queryClient.invalidateQueries({ queryKey: ['std-job-matches', vesselId] })
      setActionError(null)
      setActionMessage(
        `Critical jobs undo completed. Removed ${result.removed ?? 0}, unmarked ${result.unmarked ?? 0}, skipped ${result.skipped ?? 0}.`
      )
    },
    onError: (error: unknown) => setActionError(getApiErrorMessage(error)),
  })

  const handleCMSUpload = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    const formData = new FormData()
    formData.append('file', file)
    try {
      await apiClient.post(`/vessels/${vesselId}/jobs/upload-cms-mapping`, formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      })
      refreshJobs()
      setActionError(null)
      setActionMessage('CMS mapping upload completed.')
    } catch (error) {
      setActionError(getApiErrorMessage(error))
    }
  }, [vesselId, refreshJobs])

  const toggleSelect = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      next.has(id) ? next.delete(id) : next.add(id)
      return next
    })
  }, [])

  const jobs: Job[] = useMemo(
    () => (data?.items ?? []).filter((job: Job) => !(filterNoCMS && job.cms_id)),
    [data?.items, filterNoCMS]
  )
  const activeSelectedJob = useMemo(() => {
    if (selectedIds.size === 1) {
      const selectedId = Array.from(selectedIds)[0]
      return jobs.find((j) => j.id === selectedId) || null
    }
    return null
  }, [selectedIds, jobs])
  const total = data?.total ?? 0
  const totalPages = Math.max(1, Math.ceil(total / pageSize))

  const frequencySearchOptions = useMemo(() => {
    const items = frequenciesQuery.data ?? []
    const list: { label: string; value: string }[] = []
    
    items.forEach((item) => {
      if (item.frequency_type) {
        const type = item.frequency_type.toLowerCase()
        const val = item.frequency ? parseInt(String(item.frequency)) : 1
        const label = item.frequency ? `${val} ${type.charAt(0).toUpperCase() + type.slice(1)}` : type.charAt(0).toUpperCase() + type.slice(1)
        const value = item.frequency ? `${val}_${type}` : type
        
        if (!list.some((x) => x.value === value)) {
          list.push({ label, value })
        }
      } else if (item.frequency) {
        const val = parseInt(String(item.frequency))
        const label = `${val} Hours`
        const value = `${val}_`
        if (!list.some((x) => x.value === value)) {
          list.push({ label, value })
        }
      }
    })
    
    // Sort numerically by frequency value
    return list.sort((a, b) => {
      const aMatch = a.value.match(/^(\d+)/)
      const bMatch = b.value.match(/^(\d+)/)
      if (aMatch && bMatch) {
        return parseInt(aMatch[1]) - parseInt(bMatch[1])
      }
      return a.label.localeCompare(b.label)
    })
  }, [frequenciesQuery.data])

  const hasActiveFilters = Boolean(
    filterQC ||
    filterCritical ||
    filterSourceFile ||
    filterUnmapped ||
    filterFreqType ||
    filterFreqValue ||
    filterNoCMS ||
    filterSourceKind ||
    normalizedJobIds ||
    search.trim()
  )
  const activeSourceFilterLabel =
    SOURCE_FILTER_OPTIONS.find((option) => option.value === filterSourceKind)?.label ?? filterSourceKind
  
  const clearFilters = useCallback(() => {
    setFilterQC('')
    setFilterCritical('')
    setFilterSourceFile('')
    setFilterUnmapped(false)
    setFilterFreqType('')
    setFilterFreqValue('')
    setFilterNoCMS(false)
    setFilterSourceKind('')
    setFilterJobIds('')
    setSearch('')
    setPage(1)
  }, [])
  
  React.useEffect(() => {
    setPage(1)
  }, [filterQC, filterCritical, filterSourceFile, filterUnmapped, filterFreqType, filterFreqValue, filterNoCMS, filterSourceKind, filterJobIds, search, sortBy, sortOrder, pageSize])

  React.useEffect(() => {
    const sourceKindParam = searchParams.get('source_kind') ?? ''
    if (sourceKindParam !== filterSourceKind) {
      setFilterSourceKind(sourceKindParam)
    }
    const jobIdsParam = searchParams.get('job_ids') ?? ''
    if (jobIdsParam !== filterJobIds) {
      setFilterJobIds(jobIdsParam)
    }
  }, [searchParams])

  React.useEffect(() => {
    const next = new URLSearchParams(searchParams)
    if (filterJobIds) {
      next.set('job_ids', filterJobIds)
    } else {
      next.delete('job_ids')
    }
    if (filterSourceKind) {
      next.set('source_kind', filterSourceKind)
    } else {
      next.delete('source_kind')
    }
    if (next.toString() !== searchParams.toString()) {
      setSearchParams(next, { replace: true })
    }
  }, [filterSourceKind, filterJobIds, searchParams, setSearchParams])

  React.useEffect(() => {
    if (page > totalPages) setPage(totalPages)
  }, [page, totalPages])

  React.useEffect(() => {
    if (!jobs.length) {
      setSelectedJob(null)
      setEditingJob(null)
      return
    }

    if (selectedJob) {
      const refreshed = jobs.find((job) => job.id === selectedJob.id)
      if (refreshed) setSelectedJob(refreshed)
    }

    if (editingJob) {
      const refreshed = jobs.find((job) => job.id === editingJob.id)
      if (refreshed) setEditingJob(refreshed)
    }
  }, [jobs, selectedJob, editingJob])

  const componentOptions: ComponentOption[] = useMemo(
    () => (componentOptionsQuery.data?.items ?? []).filter((component: ComponentOption) => component.qc_status !== 'rejected'),
    [componentOptionsQuery.data?.items]
  )

  const batchComponentOptions = useMemo(() => {
    const opts = [
      { value: '', label: 'Component - no change' },
      { value: '__unmapped__', label: 'Unmapped' }
    ]
    componentOptions.forEach((c) => {
      opts.push({ value: c.id, label: c.component_name })
    })
    return opts
  }, [componentOptions])

  const getFilteredComponentsForJob = useCallback((job: Job | null | undefined) => {
    if (!job) return componentOptions
    const matched: ComponentOption[] = []
    const others: ComponentOption[] = []
    for (const c of componentOptions) {
      const isManualMatch =
        (job.source_manual_id && c.source_manual_id && c.source_manual_id === job.source_manual_id) ||
        (job.pdf_reference && c.pdf_reference && c.pdf_reference.toLowerCase().trim() === job.pdf_reference.toLowerCase().trim())
      if (isManualMatch) {
        matched.push(c)
      } else {
        others.push(c)
      }
    }
    return [...matched, ...others]
  }, [componentOptions])

  const mergeTargetId = useMemo(() => {
    if (selectedJob && selectedIds.has(selectedJob.id)) return selectedJob.id
    return Array.from(selectedIds)[0]
  }, [selectedIds, selectedJob])

  const [isExporting, setIsExporting] = useState(false)
  const [exportError, setExportError] = useState<string | null>(null)
  const [exportSuccess, setExportSuccess] = useState(false)

  const activeFiltersSummary = useMemo(() => {
    const parts: string[] = []
    if (filterSourceFile) parts.push(`Source Manual: ${filterSourceFile}`)
    if (filterQC) parts.push(`QC Status: ${filterQC}`)
    if (filterCritical) parts.push(`Critical: ${filterCritical}`)
    if (filterUnmapped) parts.push(`Unmapped Only`)
    if (search) parts.push(`Search: "${search}"`)
    return parts.length > 0 ? parts.join(' • ') : 'All Jobs (No Filter Active)'
  }, [filterSourceFile, filterQC, filterCritical, filterUnmapped, search])

  const handleQcExport = async () => {
    setIsExporting(true)
    setExportError(null)
    setExportSuccess(false)
    try {
      const params: Record<string, string> = {}
      if (filterSourceFile) params.pdf_reference = filterSourceFile
      if (filterQC) params.qc_status = filterQC
      if (filterCritical) params.is_critical = filterCritical
      if (filterUnmapped) params.is_unmapped = 'true'
      if (search) params.search = search

      const res = await apiClient.get(`/vessels/${vesselId}/jobs/qc-export`, {
        params,
        responseType: 'blob',
        timeout: 300_000,
      })
      const disposition = res.headers['content-disposition'] ?? ''
      const match = disposition.match(/filename="?([^"]+)"?/)
      const filename = match ? match[1] : 'Jobs_QC.xlsx'
      const url = URL.createObjectURL(res.data)
      const a = document.createElement('a')
      a.href = url
      a.download = filename
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)

      setExportSuccess(true)
      setTimeout(() => {
        setIsExporting(false)
        setExportSuccess(false)
      }, 1500)
    } catch (err: any) {
      const msg = err?.response?.data?.detail ?? err?.message ?? 'QC export failed.'
      setExportError(msg)
    }
  }

  return (
    <>
      <div className="flex flex-col gap-6">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold text-white">Jobs Review</h1>
            <p className="mt-1 text-sm text-slate-400">Review, merge, split, and correct extracted maintenance jobs.</p>
          </div>
          <div className="flex items-center gap-2">
            {selectedIds.size > 0 && (
              <div className="flex items-center gap-2 border border-slate-700 bg-slate-900/60 px-3 py-1.5 rounded-xl shadow-inner">
                <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider mr-1">
                  Actions ({selectedIds.size}):
                </span>
                
                {selectedIds.size === 1 && activeSelectedJob && (
                  <>
                    <button
                      onClick={() => {
                        setSelectedJob(activeSelectedJob)
                        setEditingJob(activeSelectedJob)
                        setCreateDraft(null)
                      }}
                      className="flex items-center gap-1 rounded-lg border border-sky-700 px-2.5 py-1 text-xs font-medium text-sky-300 hover:bg-sky-950/40"
                      title="Edit selected job"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                      Edit
                    </button>
                    <button
                      onClick={() => {
                        setSelectedJob(activeSelectedJob)
                        setCreateDraft(activeSelectedJob)
                        setEditingJob(null)
                      }}
                      className="flex items-center gap-1 rounded-lg border border-violet-750 px-2.5 py-1 text-xs font-medium text-violet-300 hover:bg-violet-950/40"
                      title="Split selected job"
                    >
                      <Copy className="h-3.5 w-3.5" />
                      Split
                    </button>
                    <button
                      onClick={() => {
                        const pageRef = activeSelectedJob.source_page_number ?? activeSelectedJob.page_reference
                        openManualInNewTab(
                          activeSelectedJob.source_manual_id,
                          activeSelectedJob.source_manual_name || activeSelectedJob.pdf_reference,
                          pageRef
                        )
                      }}
                      disabled={!activeSelectedJob.source_manual_id}
                      className="flex items-center gap-1 rounded-lg border border-amber-705 px-2.5 py-1 text-xs font-medium text-amber-300 hover:bg-amber-950/40 disabled:opacity-40"
                      title="Preview manual pages"
                    >
                      <FileSearch className="h-3.5 w-3.5" />
                      Preview PDF
                    </button>
                  </>
                )}
                
                <button
                  onClick={() => bulkAcceptMutation.mutate(Array.from(selectedIds))}
                  disabled={bulkAcceptMutation.isPending}
                  className="flex items-center gap-1.5 rounded-lg bg-green-700 px-2.5 py-1 text-xs font-medium text-white hover:bg-green-600 disabled:opacity-50"
                  title="QC Accept selected jobs"
                >
                  <CheckCircle className="h-3.5 w-3.5" />
                  Accept
                </button>
                
                <button
                  onClick={() => bulkRejectMutation.mutate(Array.from(selectedIds))}
                  disabled={bulkRejectMutation.isPending}
                  className="flex items-center gap-1.5 rounded-lg bg-red-700 px-2.5 py-1 text-xs font-medium text-white hover:bg-red-600 disabled:opacity-50"
                  title="QC Reject selected jobs"
                >
                  <XCircle className="h-3.5 w-3.5" />
                  Reject
                </button>

                {selectedIds.size > 1 && (
                  <button
                    onClick={() => setShowBatchPanel((value) => !value)}
                    className="flex items-center gap-1.5 rounded-lg border border-violet-750 px-2.5 py-1 text-xs font-medium text-violet-300 hover:bg-slate-800"
                    title="Batch edit selected jobs"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    Batch Edit
                  </button>
                )}

                {selectedIds.size >= 2 && (
                  <button
                    onClick={() => mergeJobsMutation.mutate({ ids: Array.from(selectedIds), targetId: mergeTargetId })}
                    disabled={mergeJobsMutation.isPending}
                    className="flex items-center gap-1.5 rounded-lg border border-sky-750 px-2.5 py-1 text-xs font-medium text-sky-300 hover:bg-slate-800 disabled:opacity-50"
                    title="Merge selected jobs"
                  >
                    <GitMerge className="h-3.5 w-3.5" />
                    Merge Selected
                  </button>
                )}

                <button
                  onClick={() => {
                    if (window.confirm(`Deactivate ${selectedIds.size} selected job(s)? This cannot be undone.`)) {
                      bulkDeleteMutation.mutate(Array.from(selectedIds))
                    }
                  }}
                  disabled={bulkDeleteMutation.isPending}
                  className="flex items-center gap-1.5 rounded-lg bg-rose-900 px-2.5 py-1 text-xs font-medium text-rose-200 hover:bg-rose-800 disabled:opacity-50"
                  title="Deactivate selected jobs"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Deactivate
                </button>
              </div>
            )}
            {/* Import Excel */}
            <button
              onClick={() => fileInputRef.current?.click()}
              className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800 hover:text-white"
            >
              <Upload className="h-3.5 w-3.5" />
              Import Excel
            </button>
            <input ref={fileInputRef} type="file" accept=".xlsx,.csv" className="hidden" onChange={handleExcelImport} />
            <a
              href={`${apiClient.defaults.baseURL}/vessels/jobs/import-template`}
              download="jobs_import_template.xlsx"
              className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800 hover:text-white"
            >
              <FileDown className="h-3.5 w-3.5" />
              Template
            </a>

            <button
              onClick={handleQcExport}
              title="Download Jobs QC Review sheet (with Reviewer QC / Notes columns for offline review)"
              className="flex items-center gap-1.5 rounded-lg bg-violet-400 hover:bg-violet-300 px-3 py-1.5 text-xs font-bold text-black border border-violet-300 shadow-sm transition-colors"
            >
              <Download className="h-3.5 w-3.5" />
              QC Export
            </button>
            <label className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800">
              <Upload className="h-3.5 w-3.5" />
              Upload CMS Mapping
              <input type="file" accept=".csv" className="hidden" onChange={handleCMSUpload} />
            </label>
            <button
              onClick={() => setShowSnipModal(true)}
              className="flex items-center gap-1.5 rounded-lg border border-sky-700 px-3 py-1.5 text-xs font-medium text-sky-300 hover:bg-slate-800"
            >
              <Scissors className="h-3.5 w-3.5" />
              Snip &amp; Extract
            </button>
            <button onClick={() => { setCreateDraft({ qc_status: 'pending' }); setEditingJob(null) }} className="flex items-center gap-1.5 rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-500">
              <Plus className="h-3.5 w-3.5" />
              Add Job
            </button>
            <button
              onClick={() => addCriticalJobsMutation.mutate()}
              disabled={addCriticalJobsMutation.isPending}
              className="flex items-center gap-1.5 rounded-lg border border-amber-700 px-3 py-1.5 text-xs font-medium text-amber-300 hover:bg-slate-800 disabled:opacity-50"
            >
              <AlertCircle className="h-3.5 w-3.5" />
              {addCriticalJobsMutation.isPending ? 'Adding Critical...' : 'Add Critical Jobs'}
            </button>
            <button
              onClick={() => undoCriticalJobsMutation.mutate()}
              disabled={undoCriticalJobsMutation.isPending}
              className="flex items-center gap-1.5 rounded-lg border border-rose-700 px-3 py-1.5 text-xs font-medium text-rose-300 hover:bg-slate-800 disabled:opacity-50"
            >
              <XCircle className="h-3.5 w-3.5" />
              {undoCriticalJobsMutation.isPending ? 'Undoing Critical...' : 'Undo Critical Jobs'}
            </button>
            {Object.keys(edits).length > 0 ? (
              <button
                onClick={() => saveInlineEditsMutation.mutate(edits)}
                disabled={saveInlineEditsMutation.isPending}
                className="flex items-center gap-1.5 rounded-lg bg-violet-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-violet-500 disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" />
                Save {Object.keys(edits).length} edit(s)
              </button>
            ) : null}
          </div>
        </div>

        {actionError ? (
          <div className="rounded-xl border border-red-900/60 bg-red-950/40 px-4 py-3 text-sm text-red-200">
            {actionError}
          </div>
        ) : null}

        {actionMessage ? (
          <div className="rounded-xl border border-green-900/60 bg-green-950/30 px-4 py-3 text-sm text-green-200">
            {actionMessage}
          </div>
        ) : null}

        {showBatchPanel && selectedIds.size > 0 ? (
          <div className="rounded-xl border border-violet-700 bg-violet-900/20 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <p className="text-sm font-semibold text-violet-300">Batch Update - {selectedIds.size} selected job(s)</p>
              <button onClick={() => { setShowBatchPanel(false); setBatchFields({}) }} className="text-slate-500 hover:text-white">
                <XCircle className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs text-slate-400">Fill only the fields you want to update. Empty fields are ignored.</p>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
              <FilterableDropdown
                value={batchFields.component_id ?? ''}
                onChange={(val) => setBatchFields((prev) => ({ ...prev, component_id: val }))}
                options={batchComponentOptions}
                placeholder="Component - no change"
                className="py-1.5 text-slate-200"
                menuWidthClassName="w-[300px]"
              />
              <input value={batchFields.frequency ?? ''} onChange={(e) => setBatchFields((prev) => ({ ...prev, frequency: e.target.value }))} placeholder="Frequency" className="rounded border border-slate-700 bg-slate-800 px-2 py-1.5 text-xs text-slate-200 focus:border-violet-500 focus:outline-none" />
              <select value={batchFields.frequency_type ?? ''} onChange={(e) => setBatchFields((prev) => ({ ...prev, frequency_type: e.target.value }))} className="rounded border border-slate-700 bg-slate-800 px-2 py-1.5 text-xs text-slate-200 focus:border-violet-500 focus:outline-none">
                <option value="">Frequency Type - no change</option>
                {FREQUENCY_OPTIONS.map((option) => <option key={option} value={option}>{option.replace('_', ' ')}</option>)}
              </select>
              <RankSelect
                value={batchFields.performing_rank ?? ''}
                options={rankOptions}
                onChange={(value) => setBatchFields((prev) => ({ ...prev, performing_rank: value }))}
                placeholder="Performing Rank - no change"
                className="rounded border border-slate-700 bg-slate-800 px-2 py-1.5 text-xs text-slate-200 focus:border-violet-500 focus:outline-none"
              />
              <RankSelect
                value={batchFields.verifying_rank ?? ''}
                options={rankOptions}
                onChange={(value) => setBatchFields((prev) => ({ ...prev, verifying_rank: value }))}
                placeholder="Verifying Rank - no change"
                className="rounded border border-slate-700 bg-slate-800 px-2 py-1.5 text-xs text-slate-200 focus:border-violet-500 focus:outline-none"
              />
              <input value={batchFields.cms_id ?? ''} onChange={(e) => setBatchFields((prev) => ({ ...prev, cms_id: e.target.value }))} placeholder="CMS ID" className="rounded border border-slate-700 bg-slate-800 px-2 py-1.5 text-xs text-slate-200 focus:border-violet-500 focus:outline-none" />
              <select value={batchFields.qc_status ?? ''} onChange={(e) => setBatchFields((prev) => ({ ...prev, qc_status: e.target.value }))} className="rounded border border-slate-700 bg-slate-800 px-2 py-1.5 text-xs text-slate-200 focus:border-violet-500 focus:outline-none">
                <option value="">QC - no change</option>
                <option value="pending">Pending</option>
                <option value="accepted">Accepted</option>
                <option value="modified">Modified</option>
                <option value="rejected">Rejected</option>
              </select>
              <select value={batchFields.is_critical ?? ''} onChange={(e) => setBatchFields((prev) => ({ ...prev, is_critical: e.target.value }))} className="rounded border border-slate-700 bg-slate-800 px-2 py-1.5 text-xs text-slate-200 focus:border-violet-500 focus:outline-none">
                <option value="">Criticality - no change</option>
                <option value="true">Critical</option>
                <option value="false">Non-Critical</option>
              </select>
              <input value={batchFields.remarks ?? ''} onChange={(e) => setBatchFields((prev) => ({ ...prev, remarks: e.target.value }))} placeholder="Remarks" className="rounded border border-slate-700 bg-slate-800 px-2 py-1.5 text-xs text-slate-200 focus:border-violet-500 focus:outline-none" />
            </div>
            <div className="flex items-center gap-3">
              <button
                onClick={() => {
                  const cleaned: BatchJobFields = { ...batchFields }
                  if (cleaned.component_id === '__unmapped__') cleaned.component_id = ''
                  const hasAny = Object.values(cleaned).some((value) => value !== undefined && value !== '')
                  if (!hasAny) return
                  bulkUpdateMutation.mutate({ ids: Array.from(selectedIds), updates: cleaned })
                }}
                disabled={bulkUpdateMutation.isPending}
                className="flex items-center gap-1.5 rounded-lg bg-violet-600 px-4 py-2 text-sm font-medium text-white hover:bg-violet-500 disabled:opacity-50"
              >
                <Save className="h-4 w-4" />
                Apply to {selectedIds.size} job(s)
              </button>
              <button onClick={() => setBatchFields({})} className="text-xs text-slate-500 hover:text-slate-300">
                Clear fields
              </button>
            </div>
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-2">
          <button onClick={() => setFilterUnmapped(!filterUnmapped)} className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs transition-colors ${filterUnmapped ? 'border-amber-600 bg-amber-900/20 text-amber-300' : 'border-slate-700 text-slate-400 hover:bg-slate-800'}`}>
            <AlertCircle className="h-3 w-3" />
            Unmapped
          </button>
          <button onClick={() => setFilterNoCMS(!filterNoCMS)} className={`rounded-lg border px-3 py-1.5 text-xs transition-colors ${filterNoCMS ? 'border-sky-600 bg-sky-900/20 text-sky-300' : 'border-slate-700 text-slate-400 hover:bg-slate-800'}`}>
            CMS Codes Pending
          </button>
          <select value={filterSourceKind} onChange={(e) => { setFilterJobIds(''); setFilterSourceKind(e.target.value) }} className="rounded-lg border border-slate-700 bg-slate-800 px-2 py-1.5 text-xs text-slate-200 focus:border-sky-500 focus:outline-none">
            {SOURCE_FILTER_OPTIONS.map((option) => (
              <option key={option.value || 'all'} value={option.value}>{option.label}</option>
            ))}
          </select>
          <div className="w-48">
            <SearchableSelect
              options={frequencySearchOptions}
              value={filterFreqType && filterFreqValue ? `${filterFreqValue}_${filterFreqType}` : filterFreqType}
              onChange={(val) => {
                if (!val) {
                  setFilterFreqType('')
                  setFilterFreqValue('')
                } else if (val.includes('_')) {
                  const [fVal, fType] = val.split('_')
                  setFilterFreqType(fType)
                  setFilterFreqValue(fVal)
                } else {
                  setFilterFreqType(val)
                  setFilterFreqValue('')
                }
              }}
              placeholder="All Frequency"
              allowCustom={false}
            />
          </div>
          <select value={filterCritical} onChange={(e) => setFilterCritical(e.target.value)} className="rounded-lg border border-slate-700 bg-slate-800 px-2 py-1.5 text-xs text-slate-200 focus:border-sky-500 focus:outline-none">
            <option value="">All Criticality</option>
            <option value="true">Critical</option>
            <option value="false">Non-Critical</option>
          </select>
          <select value={filterQC} onChange={(e) => setFilterQC(e.target.value)} className="rounded-lg border border-slate-700 bg-slate-800 px-2 py-1.5 text-xs text-slate-200 focus:border-sky-500 focus:outline-none">
            <option value="">All QC</option>
            <option value="pending">Pending</option>
            <option value="accepted">Accepted</option>
            <option value="rejected">Rejected</option>
            <option value="modified">Modified</option>
          </select>
          <div className="w-56">
            <SearchableSelect
              options={sourceFilesQuery.data ?? []}
              value={filterSourceFile}
              onChange={setFilterSourceFile}
              placeholder="All Source Files"
              allowCustom
            />
          </div>
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search jobs..."
            className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-200 focus:border-sky-500 focus:outline-none"
          />
          <select value={sortBy} onChange={(e) => setSortBy(e.target.value)} className="rounded-lg border border-slate-700 bg-slate-800 px-2 py-1.5 text-xs text-slate-200 focus:border-sky-500 focus:outline-none">
            {SORT_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
          <select value={sortOrder} onChange={(e) => setSortOrder(e.target.value as 'asc' | 'desc')} className="rounded-lg border border-slate-700 bg-slate-800 px-2 py-1.5 text-xs text-slate-200 focus:border-sky-500 focus:outline-none">
            <option value="asc">Sort A-Z / Low-High</option>
            <option value="desc">Sort Z-A / High-Low</option>
          </select>
        </div>

        <div className="overflow-auto max-h-[65vh] rounded-xl border border-slate-800 bg-slate-900">
          {isLoading ? (
            <div className="py-16 text-center text-slate-500">Loading jobs...</div>
          ) : jobs.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-3 px-6 py-16 text-center">
              {hasActiveFilters ? (
                <>
                  <div className="text-slate-400">
                    No jobs match the current filters.
                    {filterSourceKind ? (
                      <div className="mt-1 text-xs text-slate-500">
                        Active source filter: {activeSourceFilterLabel}
                      </div>
                    ) : null}
                  </div>
                  <button
                    onClick={clearFilters}
                    className="rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-sm text-slate-200 hover:bg-slate-700"
                  >
                    Clear filters
                  </button>
                </>
              ) : (
                <div className="text-slate-500">
                  No jobs found yet. Extract from Manual Review after component matching is complete.
                </div>
              )}
            </div>
          ) : (
            <table className="min-w-[2350px] w-full text-sm">
              <thead>
                <tr className="sticky top-0 z-10 border-b border-slate-700 bg-slate-900 text-left text-xs uppercase text-slate-500">
                  <th className="w-8 px-4 py-3"><input type="checkbox" checked={selectedIds.size === jobs.length && jobs.length > 0} onChange={(e) => setSelectedIds(e.target.checked ? new Set(jobs.map((job) => job.id)) : new Set())} className="h-3.5 w-3.5 rounded" /></th>
                  <th className="px-4 py-3">{renderSortHeader('Job Name', 'job_name')}</th>
                  <th className="px-4 py-3">{renderSortHeader('Component', 'component')}</th>
                  <th className="px-4 py-3 whitespace-nowrap">Ship Component Code</th>
                  <th className="px-4 py-3">{renderSortHeader('Code', 'job_code')}</th>
                  <th className="px-4 py-3">Procedure</th>
                  <th className="px-4 py-3">{renderSortHeader('Frequency', 'frequency')}</th>
                  <th className="px-4 py-3">Ranks</th>
                  <th className="px-4 py-3">CMS ID</th>
                  <th className="px-4 py-3">{renderSortHeader('Critical', 'criticality')}</th>
                  <th className="px-4 py-3">{renderSortHeader('Confidence', 'confidence')}</th>
                  <th className="px-4 py-3">Source Type</th>
                  <th className="px-4 py-3">{renderSortHeader('Source Reference', 'source_reference')}</th>
                  <th className="px-4 py-3">{renderSortHeader('Source', 'created_at')}</th>
                  <th className="px-4 py-3">{renderSortHeader('Remarks', 'remarks')}</th>
                  <th className="px-4 py-3">{renderSortHeader('QC', 'qc_status')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {jobs.map((job) => {
                  const pageRef = job.source_page_number ?? job.page_reference
                  const sourceLabel = job.source_manual_name ?? job.pdf_reference ?? 'Manual'
                  const sourceKinds = job.source_kinds ?? []
                  return (
                    <tr
                      key={job.id}
                      className={`cursor-pointer transition-colors hover:bg-slate-800/60 ${selectedIds.has(job.id) ? 'bg-sky-900/10' : ''} ${selectedJob?.id === job.id ? 'bg-slate-800/70' : ''} ${job.is_unmapped ? 'border-l-2 border-amber-600' : ''}`}
                      onClick={() => {
                        setSelectedJob(job)
                      }}
                      onDoubleClick={() => {
                        setSelectedJob(job)
                        setEditingJob(job)
                        setCreateDraft(null)
                      }}
                    >
                      <td className="px-4 py-3" onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}><input type="checkbox" checked={selectedIds.has(job.id)} onChange={() => toggleSelect(job.id)} className="h-3.5 w-3.5 rounded" /></td>
                      <td className="px-4 py-3">
                        <input
                          value={edits[job.id]?.job_name ?? job.job_name}
                          onChange={(e) => setEdit(job.id, 'job_name', e.target.value)}
                          className="w-[320px] rounded border border-slate-700 bg-slate-800 px-2 py-1 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                          title={job.job_name}
                        />
                      </td>
                      <td className="px-4 py-3">
                        <FilterableDropdown
                          value={edits[job.id]?.component_id ?? (job.component_id ?? '')}
                          onChange={(val) => setEdit(job.id, 'component_id', val)}
                          options={[
                            { value: '', label: 'Unmapped' },
                            ...getFilteredComponentsForJob(job).map((component) => ({
                              value: component.id,
                              label: component.component_name
                            }))
                          ]}
                          placeholder="Unmapped"
                          className="w-[240px] px-2 py-1 text-slate-200 bg-slate-800 border-slate-700"
                          menuWidthClassName="w-[300px]"
                        />
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap font-mono text-xs text-sky-300">
                        {(() => {
                          const activeCompId = edits[job.id]?.component_id ?? job.component_id
                          if (!activeCompId) return '-'
                          if (edits[job.id]?.component_id !== undefined) {
                            return componentOptions.find((c) => c.id === activeCompId)?.component_code || '-'
                          }
                          return job.component_code || componentOptions.find((c) => c.id === activeCompId)?.component_code || '-'
                        })()}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap font-mono text-xs text-slate-400">
                        <input
                          value={edits[job.id]?.job_code ?? (job.job_code ?? '')}
                          onChange={(e) => setEdit(job.id, 'job_code', e.target.value)}
                          className="w-24 rounded border border-slate-700 bg-slate-800 px-2 py-1 text-xs text-slate-200 focus:border-sky-500 focus:outline-none"
                        />
                      </td>
                      <td className="px-4 py-3"><div className="max-w-[360px] truncate whitespace-nowrap text-xs text-slate-400" title={job.job_description ?? ''}>{job.job_description ?? '-'}</div></td>
                      <td className="px-4 py-3 whitespace-nowrap text-slate-300">
                        <div className="flex items-center gap-2">
                          <input
                            value={edits[job.id]?.frequency ?? (job.frequency != null ? String(job.frequency) : '')}
                            onChange={(e) => setEdit(job.id, 'frequency', e.target.value)}
                            className="w-16 rounded border border-slate-700 bg-slate-800 px-2 py-1 text-xs text-slate-200 focus:border-sky-500 focus:outline-none"
                          />
                          <select
                            value={edits[job.id]?.frequency_type ?? (job.frequency_type ?? '')}
                            onChange={(e) => setEdit(job.id, 'frequency_type', e.target.value)}
                            className="w-36 rounded border border-slate-700 bg-slate-800 px-2 py-1 text-xs text-slate-200 focus:border-sky-500 focus:outline-none"
                          >
                            <option value="">-</option>
                            {FREQUENCY_OPTIONS.map((option) => <option key={option} value={option}>{option.replace('_', ' ')}</option>)}
                          </select>
                        </div>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap text-xs">
                        <div className="flex flex-col gap-1">
                          <RankSelect
                            value={edits[job.id]?.performing_rank ?? (job.performing_rank ?? '')}
                            options={rankOptions}
                            onChange={(value) => setEdit(job.id, 'performing_rank', value)}
                            placeholder="Performing"
                            className="w-40 rounded border border-slate-700 bg-slate-800 px-2 py-1 text-xs text-slate-200 focus:border-sky-500 focus:outline-none"
                          />
                          <RankSelect
                            value={edits[job.id]?.verifying_rank ?? (job.verifying_rank ?? '')}
                            options={rankOptions}
                            onChange={(value) => setEdit(job.id, 'verifying_rank', value)}
                            placeholder="Verifying"
                            className="w-40 rounded border border-slate-700 bg-slate-800 px-2 py-1 text-xs text-slate-200 focus:border-sky-500 focus:outline-none"
                          />
                        </div>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap text-xs">
                        <input
                          value={edits[job.id]?.cms_id ?? (job.cms_id ?? '')}
                          onChange={(e) => setEdit(job.id, 'cms_id', e.target.value)}
                          className="w-28 rounded border border-slate-700 bg-slate-800 px-2 py-1 text-xs text-slate-200 focus:border-sky-500 focus:outline-none"
                        />
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <select
                          value={String(edits[job.id]?.is_critical ?? job.is_critical)}
                          onChange={(e) => setEdit(job.id, 'is_critical', e.target.value === 'true')}
                          className="rounded border border-slate-700 bg-slate-800 px-2 py-1 text-xs text-slate-200 focus:border-sky-500 focus:outline-none"
                        >
                          <option value="false">Non-Critical</option>
                          <option value="true">Critical</option>
                        </select>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">{job.confidence_score != null ? <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${job.confidence_score >= 85 ? 'bg-green-700 text-green-100' : job.confidence_score >= 60 ? 'bg-amber-700 text-amber-100' : 'bg-red-700 text-red-100'}`}>{job.confidence_score}%</span> : '-'}</td>
                      <td className="px-4 py-3">
                        <div className="flex max-w-[210px] flex-wrap gap-1">
                          {sourceKinds.length > 0 ? sourceKinds.map((kind) => (
                            <span key={kind} className="rounded-full bg-slate-800 px-2 py-0.5 text-[11px] text-slate-300">
                              {SOURCE_FILTER_OPTIONS.find((option) => option.value === kind)?.label ?? kind}
                            </span>
                          )) : <span className="text-xs text-slate-500">-</span>}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="max-w-[280px] truncate whitespace-nowrap text-xs text-slate-400" title={job.source_reference ?? ''}>
                          {job.source_reference ?? '-'}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="max-w-[220px] text-xs">
                          <button
                            onClick={() => {
                              setSelectedJob(job)
                              openManualInNewTab(job.source_manual_id, job.source_manual_name || job.pdf_reference, pageRef)
                            }}
                            disabled={!job.source_manual_id}
                            className="inline-flex items-center gap-1 whitespace-nowrap text-sky-400 hover:underline disabled:opacity-40 disabled:no-underline"
                            title={`${sourceLabel} page ${pageRef ?? '-'}`}
                          >
                            <ExternalLink className="h-3 w-3" />
                            {pageRef != null ? `p.${pageRef}` : 'No page'}
                          </button>
                          <div className="mt-1 truncate whitespace-nowrap text-slate-500" title={sourceLabel}>{sourceLabel}</div>
                        </div>
                      </td>
                      <td className="px-4 py-3" onClick={(e) => e.stopPropagation()}>
                        <input
                          value={edits[job.id]?.remarks ?? (job.remarks ?? '')}
                          onChange={(e) => setEdit(job.id, 'remarks', e.target.value)}
                          placeholder="Remarks..."
                          title={job.remarks ?? ''}
                          className="w-44 rounded border border-slate-700 bg-slate-800 px-2 py-1 text-xs text-slate-200 focus:border-sky-500 focus:outline-none"
                        />
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <select
                          value={edits[job.id]?.qc_status ?? job.qc_status}
                          onChange={(e) => setEdit(job.id, 'qc_status', e.target.value)}
                          className="rounded border border-slate-700 bg-slate-800 px-2 py-1 text-xs text-slate-200 focus:border-sky-500 focus:outline-none"
                        >
                          <option value="pending">Pending</option>
                          <option value="accepted">Accepted</option>
                          <option value="modified">Modified</option>
                          <option value="rejected">Rejected</option>
                        </select>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}
        </div>
        {total > 0 ? (
          <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-900 px-4 py-2.5">
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <span>{total} total</span>
              <span>·</span>
              <span>Show</span>
              <select
                value={pageSize}
                onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1) }}
                className="rounded border border-slate-700 bg-slate-800 px-2 py-0.5 text-xs text-slate-300"
              >
                {PAGE_SIZE_OPTIONS.map((size) => <option key={size} value={size}>{size}</option>)}
              </select>
              <span>per page</span>
            </div>
            <div className="flex items-center gap-1">
              <button
                onClick={() => setPage((prev) => Math.max(1, prev - 1))}
                disabled={page === 1}
                className="rounded bg-slate-800 px-2 py-1 text-xs text-slate-400 hover:bg-slate-700 disabled:opacity-40"
              >
                {'<'} Prev
              </button>
              <span className="px-3 text-xs text-slate-500">Page {page} of {totalPages}</span>
              <button
                onClick={() => setPage((prev) => Math.min(totalPages, prev + 1))}
                disabled={page >= totalPages}
                className="rounded bg-slate-800 px-2 py-1 text-xs text-slate-400 hover:bg-slate-700 disabled:opacity-40"
              >
                Next {'>'}
              </button>
            </div>
          </div>
        ) : null}
      </div>

      {/* Side-by-Side Modal overlay for Job Editor + Complete Manual Preview */}
      {(editingJob || createDraft) && (() => {
        const activeJob = editingJob ?? createDraft
        const normalizedPdf = (editorPdfRef || activeJob?.pdf_reference || '').trim().toLowerCase()
        const matchedManual = normalizedPdf ? manualByFilename.get(normalizedPdf) : undefined
        const editorManualId =
          matchedManual?.id ??
          (editorPdfRef === (activeJob?.pdf_reference ?? '') ? activeJob?.source_manual_id : null) ??
          null
        const editorManualName =
          matchedManual?.original_filename ||
          editorPdfRef ||
          activeJob?.source_manual_name ||
          activeJob?.pdf_reference ||
          null
        const editorDefaultPage = activeJob?.source_page_number ?? activeJob?.page_reference ?? (editorManualId ? 1 : null)

        return (
          <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm p-3 sm:p-4 flex items-center justify-center">
            <div className="relative w-full max-w-[96vw] h-[90vh] rounded-2xl border border-slate-800 bg-slate-900 p-4 sm:p-6 shadow-2xl flex flex-col lg:flex-row gap-4 overflow-hidden">
              <div className="w-full lg:w-1/2 h-full overflow-y-auto pr-1 sm:pr-2">
                {editingJob ? (
                  <JobEditor
                    title="Edit Job"
                    submitLabel="Save Changes"
                    initial={editingJob}
                    components={componentOptions}
                    rankOptions={rankOptions}
                    sourceFiles={sourceFilesQuery.data ?? []}
                    isPending={saveJobMutation.isPending}
                    onCancel={() => setEditingJob(null)}
                    onSplit={() => {
                      setCreateDraft(editingJob)
                      setEditingJob(null)
                    }}
                    onSubmit={(payload) => saveJobMutation.mutate({ id: editingJob.id, payload })}
                    openManualInNewTab={openManualInNewTab}
                    onPdfReferenceChange={setEditorPdfRef}
                  />
                ) : (
                  <JobEditor
                    title="Add Job"
                    submitLabel="Create Job"
                    initial={createDraft!}
                    components={componentOptions}
                    rankOptions={rankOptions}
                    sourceFiles={sourceFilesQuery.data ?? []}
                    isPending={createJobMutation.isPending}
                    onCancel={() => setCreateDraft(null)}
                    onSubmit={(payload) => createJobMutation.mutate(payload)}
                    openManualInNewTab={openManualInNewTab}
                    onPdfReferenceChange={setEditorPdfRef}
                  />
                )}
              </div>
              <div className="w-full lg:w-1/2 h-full flex flex-col min-h-0">
                <ManualPagePreview
                  vesselId={vesselId!}
                  manualId={editorManualId}
                  manualName={editorManualName}
                  title="Manual Preview"
                  subtitle="Jump to page, zoom, or drag to pan"
                  defaultPages={editorDefaultPage}
                  panelClassName="w-full h-full"
                  showTextSnippet={false}
                />
              </div>
            </div>
          </div>
        )
      })()}

      {showSnipModal && vesselId && (
        <SnipExtractJobsModal
          vesselId={vesselId}
          onClose={() => setShowSnipModal(false)}
          onSaved={() => {
            queryClient.invalidateQueries({ queryKey: ['jobs', vesselId] })
            queryClient.invalidateQueries({ queryKey: ['jobs/frequencies', vesselId] })
          }}
        />
      )}

      <ExportProgressModal
        isOpen={isExporting}
        title="Exporting Jobs QC Review Sheet"
        entityName="Jobs"
        activeFiltersSummary={activeFiltersSummary}
        onClose={() => {
          setIsExporting(false)
          setExportError(null)
          setExportSuccess(false)
        }}
        isError={!!exportError}
        errorMessage={exportError}
        isSuccess={exportSuccess}
      />
    </>
  )
}

export default JobsReview

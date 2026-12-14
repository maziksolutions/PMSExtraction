import React, { useRef } from 'react'
import { useParams } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Download, Upload, CheckCircle, AlertTriangle, FileText, ClipboardList } from 'lucide-react'
import apiClient from '@/api/client'
import { useAuthStore } from '@/store/authStore'
import { UserRole } from '@/types'

interface ExportVersion {
  id: string
  version_number: number
  status: string
  row_counts: Record<string, number> | null
  created_at: string
  generated_by: string
}

const Export: React.FC = () => {
  const { vesselId } = useParams<{ vesselId: string }>()
  const queryClient = useQueryClient()
  const { user } = useAuthStore()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const qcImportRef = useRef<HTMLInputElement>(null)
  const [downloadError, setDownloadError] = React.useState<string | null>(null)
  const [downloadMessage, setDownloadMessage] = React.useState<string | null>(null)
  const [qcImportResult, setQcImportResult] = React.useState<{ updated: number; components: number; jobs: number; spares: number } | null>(null)
  const [qcImportError, setQcImportError] = React.useState<string | null>(null)

  const directFormats = [
    { key: 'component_master', label: 'Component Master', filename: 'ship_component_master.xlsx' },
    { key: 'job_master', label: 'Job Master', filename: 'ship_job_master.xlsx' },
    { key: 'maintenance_procedure', label: 'Maintenance Procedure', filename: 'maintenance_procedure.xlsx' },
    { key: 'maintenance_reference', label: 'Maintenance Reference', filename: 'maintenance_reference.xlsx' },
    { key: 'spare_master', label: 'Spare Parts Master', filename: 'ship_spare_parts.xlsx' },
    { key: 'linked_spares', label: 'Linked Spares', filename: 'linked_spares.xlsx' },
    { key: 'spare_assembly', label: 'Spare Assemblies', filename: 'ship_spare_assemblies.xlsx' },
  ] as const

  const { data: exportsData } = useQuery({
    queryKey: ['exports', vesselId],
    queryFn: () => apiClient.get(`/vessels/${vesselId}/exports`).then((r) => r.data),
    enabled: !!vesselId,
    refetchInterval: (query) => {
      const items: ExportVersion[] = query.state.data?.items ?? []
      return items.some((item) => item.status === 'generating') ? 3000 : false
    },
  })

  const { data: schemasData } = useQuery({
    queryKey: ['export-schemas'],
    queryFn: () => apiClient.get('/export-schemas').then((r) => r.data),
  })

  const triggerExportMutation = useMutation({
    mutationFn: () => apiClient.post(`/vessels/${vesselId}/exports`).then((r) => r.data),
    onSuccess: async (exportVersion) => {
      queryClient.invalidateQueries({ queryKey: ['exports', vesselId] })
      if (exportVersion?.id && exportVersion?.version_number) {
        try {
          await handleDownload(exportVersion.id, exportVersion.version_number)
        } catch (error) {
          setDownloadError((error as Error).message)
        }
      }
    },
    onError: (error: Error) => setDownloadError(error.message),
  })

  const uploadSchemaMutation = useMutation({
    mutationFn: (file: File) => {
      const formData = new FormData()
      formData.append('file', file)
      return apiClient
        .post('/export-schemas', formData, {
          headers: { 'Content-Type': 'multipart/form-data' },
        })
        .then((r) => r.data)
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['export-schemas'] })
    },
  })

  const handleSchemaUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (file) uploadSchemaMutation.mutate(file)
  }

  const handleDownload = async (exportId: string, version: number) => {
    const res = await apiClient.get(`/vessels/${vesselId}/exports/${exportId}/download`, {
      responseType: 'blob',
    })
    const url = URL.createObjectURL(res.data)
    const a = document.createElement('a')
    a.href = url
    a.download = `vessel_pms_export_v${version}.xlsx`
    document.body.appendChild(a)
    a.click()
    a.remove()
    URL.revokeObjectURL(url)
    setDownloadError(null)
    setDownloadMessage(`Export v${version} downloaded successfully.`)
  }

  const handleDirectDownload = async (format: string, filename: string) => {
    const res = await apiClient.get(`/vessels/${vesselId}/exports/direct-download`, {
      params: { format },
      responseType: 'blob',
    })
    const url = URL.createObjectURL(res.data)
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    document.body.appendChild(a)
    a.click()
    a.remove()
    URL.revokeObjectURL(url)
    setDownloadError(null)
    setDownloadMessage(`${filename} downloaded successfully.`)
  }

  const handleQcExport = async () => {
    setDownloadError(null)
    try {
      const res = await apiClient.get(`/vessels/${vesselId}/spares/qc-export-all`, { responseType: 'blob', timeout: 120_000 })
      const disposition = res.headers['content-disposition'] ?? ''
      const match = disposition.match(/filename="?([^"]+)"?/)
      const filename = match ? match[1] : 'QC_Review.xlsx'
      const url = URL.createObjectURL(res.data)
      const a = document.createElement('a')
      a.href = url
      a.download = filename
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
    } catch (e: any) {
      setDownloadError(e?.response?.data?.detail ?? e?.message ?? 'QC export failed.')
    }
  }

  const qcImportMutation = useMutation({
    mutationFn: (file: File) => {
      const fd = new FormData()
      fd.append('file', file)
      return apiClient
        .post(`/vessels/${vesselId}/spares/qc-import`, fd, {
          headers: { 'Content-Type': 'multipart/form-data' },
        })
        .then((r) => r.data)
    },
    onSuccess: (data) => {
      setQcImportResult(data)
      setQcImportError(null)
    },
    onError: (e: any) => {
      setQcImportError(e?.response?.data?.detail ?? e?.message ?? 'Import failed.')
      setQcImportResult(null)
    },
  })

  const handleQcImport = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (file) {
      setQcImportResult(null)
      setQcImportError(null)
      qcImportMutation.mutate(file)
    }
    e.target.value = ''
  }

  const versions: ExportVersion[] = exportsData?.items ?? []
  const schemas = schemasData?.items ?? []
  const hasSchema = schemas.length > 0
  const isSuperAdmin = user?.role === UserRole.SuperAdmin

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-white">Export</h1>
        <p className="mt-1 text-sm text-slate-400">Generate and download vessel PMS data exports.</p>
      </div>

      <div className="rounded-xl border border-slate-800 bg-slate-900 p-5">
        <h2 className="mb-4 text-base font-semibold text-white">Pre-Export Checklist</h2>
        <div className="space-y-2.5">
          <div className="flex items-center gap-3">
            <CheckCircle className="h-4 w-4 shrink-0 text-green-400" />
            <span className="text-sm text-slate-300">
              {hasSchema ? 'Custom export template configured' : 'Default export template available'}
            </span>
            {!hasSchema && (
              <span className="text-xs text-slate-500">(optional custom template not uploaded)</span>
            )}
          </div>
          <div className="flex items-center gap-3">
            <CheckCircle className="h-4 w-4 shrink-0 text-green-400" />
            <span className="text-sm text-slate-300">At least 1 accepted record of each type</span>
          </div>
          <div className="flex items-center gap-3">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
            <span className="text-sm text-slate-300">Zero pending records required</span>
            {isSuperAdmin && (
              <button className="text-xs text-sky-400 underline hover:text-sky-300">
                Override with Super Admin approval
              </button>
            )}
          </div>
        </div>
      </div>

      {!hasSchema && (
        <div className="rounded-xl border border-amber-800 bg-amber-900/10 p-5">
          <div className="mb-3 flex items-center gap-2">
            <AlertTriangle className="h-5 w-5 text-amber-400" />
            <h2 className="text-base font-semibold text-amber-300">Optional Custom Export Template</h2>
          </div>
          <p className="mb-4 text-sm text-amber-200/70">
            Exports already work with the built-in format. Upload an Excel template only if you need a company-specific column layout.
          </p>
          <label className="flex w-fit cursor-pointer items-center gap-2 rounded-lg bg-amber-700 px-4 py-2 text-sm font-medium text-white hover:bg-amber-600">
            <Upload className="h-4 w-4" />
            Upload Custom Template
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx"
              className="hidden"
              onChange={handleSchemaUpload}
            />
          </label>
        </div>
      )}

      <div className="rounded-xl border border-slate-800 bg-slate-900 p-5">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-white">Generate Export</h2>
            <p className="mt-1 text-sm text-slate-400">
              Generates an Excel workbook with Components, Jobs, Spares, and Excluded Records sheets.
            </p>
          </div>
          <button
            onClick={() => triggerExportMutation.mutate()}
            disabled={triggerExportMutation.isPending}
            className="flex items-center gap-2 rounded-lg bg-sky-600 px-5 py-2.5 text-sm font-medium text-white hover:bg-sky-500 disabled:opacity-50"
          >
            <FileText className="h-4 w-4" />
            {triggerExportMutation.isPending ? 'Generating...' : 'Generate Export'}
          </button>
        </div>
        {triggerExportMutation.isError && (
          <div className="mt-3 rounded-lg border border-red-800 bg-red-900/20 p-3 text-sm text-red-300">
            {String((triggerExportMutation.error as any)?.response?.data?.detail ?? 'Export failed')}
          </div>
        )}
        {downloadError ? (
          <div className="mt-3 rounded-lg border border-red-800 bg-red-900/20 p-3 text-sm text-red-300">
            {downloadError}
          </div>
        ) : null}
        {downloadMessage ? (
          <div className="mt-3 rounded-lg border border-green-800 bg-green-900/20 p-3 text-sm text-green-300">
            {downloadMessage}
          </div>
        ) : null}
      </div>

      <div className="rounded-xl border border-slate-800 bg-slate-900 p-5">
        <div className="mb-4">
          <h2 className="text-base font-semibold text-white">Individual Export Formats</h2>
          <p className="mt-1 text-sm text-slate-400">
            Download each Annecy load-sheet format separately when needed.
          </p>
        </div>
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {directFormats.map((format) => (
            <button
              key={format.key}
              onClick={() => handleDirectDownload(format.key, format.filename)}
              className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950 px-4 py-3 text-left hover:border-sky-700 hover:bg-slate-900"
            >
              <div>
                <div className="text-sm font-medium text-white">{format.label}</div>
                <div className="mt-1 text-xs text-slate-500">{format.filename}</div>
              </div>
              <Download className="h-4 w-4 text-sky-400" />
            </button>
          ))}
        </div>
      </div>

      {/* ── QC Review Export ── */}
      <div className="rounded-xl border border-violet-800 bg-violet-900/10 p-5 space-y-4">
        <div className="flex items-start gap-3">
          <ClipboardList className="mt-0.5 h-5 w-5 shrink-0 text-violet-600" />
          <div>
            <h2 className="text-base font-semibold text-slate-100">QC Review Export</h2>
            <p className="mt-1 text-sm text-slate-300">
              Download an Excel workbook with all extracted Components, Jobs, and Spares — including PDF file name
              and page number for each item. Your team fills in the <strong>Reviewer&nbsp;QC</strong> column
              (accepted&nbsp;/&nbsp;rejected&nbsp;/&nbsp;modified) offline, then uploads the file back to apply the feedback in bulk.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            onClick={handleQcExport}
            className="flex items-center gap-2 rounded-lg bg-violet-600 px-4 py-2 text-sm font-medium text-white hover:bg-violet-500"
          >
            <Download className="h-4 w-4" />
            Download QC Review Sheet
          </button>

          <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-violet-700 px-4 py-2 text-sm font-medium text-slate-200 hover:bg-violet-800/40">
            <Upload className="h-4 w-4" />
            {qcImportMutation.isPending ? 'Importing…' : 'Import QC Feedback'}
            <input ref={qcImportRef} type="file" accept=".xlsx" className="hidden" onChange={handleQcImport} />
          </label>
        </div>

        {qcImportResult && (
          <div className="rounded-lg border border-green-700 bg-green-900/20 px-4 py-3 text-sm text-green-300">
            <span className="font-semibold">{qcImportResult.updated} record(s) updated</span>
            {' — '}Components: {qcImportResult.components} · Jobs: {qcImportResult.jobs} · Spares: {qcImportResult.spares}
          </div>
        )}
        {qcImportError && (
          <div className="rounded-lg border border-red-700 bg-red-900/20 px-4 py-3 text-sm text-red-300">
            {qcImportError}
          </div>
        )}

        <div className="rounded-lg bg-slate-800/50 px-4 py-3 text-xs text-slate-400 space-y-1">
          <p className="font-medium text-slate-300">How it works</p>
          <p>1. Download the sheet — each row shows PDF File + Page number so the reviewer can open the manual side-by-side.</p>
          <p>2. In the <em>Reviewer QC</em> column, type: <code className="text-violet-300">accepted</code> / <code className="text-violet-300">rejected</code> / <code className="text-violet-300">modified</code>. Leave blank to skip.</p>
          <p>3. Upload the filled-in file. QC statuses are updated instantly — only rows with a valid Reviewer QC value are changed.</p>
        </div>
      </div>

      <div className="rounded-xl border border-slate-800 bg-slate-900">
        <div className="border-b border-slate-800 px-5 py-4">
          <h2 className="text-base font-semibold text-white">Export History</h2>
        </div>
        {versions.length === 0 ? (
          <div className="py-12 text-center text-slate-500">No exports yet.</div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-800 text-left text-xs uppercase text-slate-500">
                <th className="px-5 py-3">Version</th>
                <th className="px-5 py-3">Date</th>
                <th className="px-5 py-3">Status</th>
                <th className="px-5 py-3">Components</th>
                <th className="px-5 py-3">Jobs</th>
                <th className="px-5 py-3">Spares</th>
                <th className="px-5 py-3">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800">
              {versions.map((v) => (
                <tr key={v.id} className="hover:bg-slate-800/50">
                  <td className="px-5 py-3 font-mono text-slate-300">v{v.version_number}</td>
                  <td className="px-5 py-3 text-slate-400">
                    {v.created_at?.slice(0, 16).replace('T', ' ')}
                  </td>
                  <td className="px-5 py-3">
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                        v.status === 'ready'
                          ? 'bg-green-700 text-green-100'
                          : v.status === 'generating'
                            ? 'bg-blue-700 text-blue-100'
                            : 'bg-red-700 text-red-100'
                      }`}
                    >
                      {v.status}
                    </span>
                  </td>
                  <td className="px-5 py-3 text-slate-300">{v.row_counts?.components ?? '—'}</td>
                  <td className="px-5 py-3 text-slate-300">{v.row_counts?.jobs ?? '—'}</td>
                  <td className="px-5 py-3 text-slate-300">{v.row_counts?.spares ?? '—'}</td>
                  <td className="px-5 py-3">
                    {v.status === 'ready' && (
                      <button
                        onClick={() => handleDownload(v.id, v.version_number)}
                        className="flex items-center gap-1.5 rounded bg-slate-700 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-600"
                      >
                        <Download className="h-3.5 w-3.5" />
                        Download
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}

export default Export

import React, { useState, useRef, useEffect, useMemo } from 'react'
import { ChevronDown, Search, X } from 'lucide-react'

export interface SelectOption {
  label: string
  value: string
}

interface SearchableSelectProps {
  value: string
  onChange: (val: string) => void
  options: (string | SelectOption)[]
  placeholder?: string
  searchPlaceholder?: string
  className?: string
  menuWidthClassName?: string
  disabled?: boolean
  required?: boolean
  allowCustom?: boolean
}

export const SearchableSelect: React.FC<SearchableSelectProps> = ({
  value,
  onChange,
  options,
  placeholder = 'Select...',
  searchPlaceholder = 'Search or filter...',
  className = '',
  menuWidthClassName = '',
  disabled = false,
  required = false,
  allowCustom = true,
}) => {
  const [isOpen, setIsOpen] = useState(false)
  const [search, setSearch] = useState('')
  const containerRef = useRef<HTMLDivElement>(null)

  // Normalize options to { label, value } objects
  const normalizedOptions = useMemo<SelectOption[]>(() => {
    return options.map((opt) => (typeof opt === 'string' ? { label: opt, value: opt } : opt))
  }, [options])

  // Filter options based on search query
  const filteredOptions = useMemo(() => {
    if (!search.trim()) return normalizedOptions
    const q = search.toLowerCase()
    return normalizedOptions.filter(
      (opt) => opt.label.toLowerCase().includes(q) || opt.value.toLowerCase().includes(q)
    )
  }, [normalizedOptions, search])

  // Handle outside click to close dropdown
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  // Selected option label
  const selectedOption = normalizedOptions.find((opt) => opt.value === value)
  const displayLabel = selectedOption ? selectedOption.label : value

  return (
    <div ref={containerRef} className={`relative inline-block w-full ${className}`}>
      <div
        onClick={() => {
          if (!disabled) {
            setIsOpen((prev) => !prev)
            setSearch('')
          }
        }}
        title={displayLabel || placeholder}
        className={`flex items-center justify-between rounded-lg border px-3 py-2 text-xs font-medium cursor-pointer transition-colors ${
          disabled
            ? 'border-slate-800 bg-slate-900 text-slate-500 cursor-not-allowed'
            : isOpen
            ? 'border-sky-500 bg-slate-800 text-white shadow-sm'
            : 'border-slate-700 bg-slate-800 text-slate-200 hover:border-slate-600'
        } ${required && !value ? 'border-amber-600/60' : ''}`}
      >
        <span className="truncate pr-2">
          {displayLabel ? displayLabel : <span className="text-slate-500">{placeholder}</span>}
        </span>
        <div className="flex items-center gap-1 shrink-0 text-slate-400">
          {value && !disabled && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                onChange('')
                setSearch('')
              }}
              title="Clear selection"
              className="hover:text-white p-0.5"
            >
              <X className="h-3 w-3" />
            </button>
          )}
          <ChevronDown className={`h-3.5 w-3.5 transition-transform ${isOpen ? 'rotate-180 text-sky-400' : ''}`} />
        </div>
      </div>

      {isOpen && (
        <div className={`absolute left-0 top-full z-50 mt-1 rounded-xl border border-[#efc5d3] bg-[#fffdfd] p-1.5 shadow-2xl ${menuWidthClassName || 'right-0 w-full'}`}>
          <div className="relative mb-1.5">
            <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-[#8f4a64]" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value)
                if (allowCustom) onChange(e.target.value)
              }}
              placeholder={searchPlaceholder}
              className="w-full rounded-lg border border-[#efc5d3] bg-[#fff3f7] py-1.5 pl-8 pr-7 text-xs text-[#4b1528] placeholder-[#b6778e] focus:border-[#d4537e] focus:outline-none"
              autoFocus
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="absolute right-2 top-2 text-[#8f4a64] hover:text-[#4b1528] p-0.5"
                title="Clear filter"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>

          <div className="max-h-60 overflow-y-auto space-y-0.5 custom-scrollbar">
            {filteredOptions.length === 0 ? (
              <div className="px-3 py-3 text-xs text-[#8f4a64] text-center">
                {allowCustom && search.trim() ? (
                  <span>Using custom value: &quot;<strong className="text-[#72243e]">{search}</strong>&quot;</span>
                ) : (
                  'No matching results'
                )}
              </div>
            ) : (
              filteredOptions.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  title={opt.label}
                  onClick={() => {
                    onChange(opt.value)
                    setIsOpen(false)
                    setSearch('')
                  }}
                  className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors ${
                    opt.value === value
                      ? 'bg-[#d4537e] text-[#fffdfd] font-semibold'
                      : 'text-[#72243e] hover:bg-[#fbeaf0] hover:text-[#4b1528]'
                  }`}
                >
                  <span className="truncate pr-2">{opt.label}</span>
                  {opt.value === value && <span className="text-[10px] text-[#fff3f7] font-mono shrink-0">Selected</span>}
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  )
}

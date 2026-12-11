import React, {useCallback, useEffect, useState} from 'react'
import type {InputProps, Path, SchemaType} from 'sanity'
import {Box, Button, Flex, Tooltip, Text} from '@sanity/ui'

// Text direction control for every plain text field in the Studio.
//
// - Arabic fields (named `ar`, or ending in `Ar`, e.g. titleAr, captionAr,
//   bioAr, and the items of Arabic paragraph lists) open right-to-left.
// - Every other text field opens left-to-right.
// - Each field has a small LTR / RTL switch beside it, so any field can be
//   flipped (e.g. an attribution written in Arabic). The choice is remembered
//   per field in this browser.
//
// This only changes how text is typed and shown in the Studio. Nothing new is
// stored in the documents, and the website already renders Arabic fields with
// dir="rtl".

type Dir = 'ltr' | 'rtl'

const STORAGE_PREFIX = 'wc-dir:'

function isArabicSegment(seg: Path[number]): boolean {
  return typeof seg === 'string' && (seg === 'ar' || /[a-z]Ar$/.test(seg))
}

function isArabicPath(path: Path): boolean {
  return path.some(isArabicSegment)
}

// Base type name, walking up aliases (e.g. a field of type 'text').
function baseTypeName(type: SchemaType | undefined): string | undefined {
  let t: SchemaType | undefined = type
  while (t && t.type) t = t.type as SchemaType
  return t?.name
}

function isTypedTextField(schemaType: SchemaType): boolean {
  // Only free-text fields: string and text. Not url, date, slug, etc.
  const own = schemaType.name
  const isText = own === 'text' || baseTypeName(schemaType) === 'text'
  const isString = own === 'string' || (schemaType.jsonType === 'string' && baseTypeName(schemaType) === 'string')
  if (!isText && !isString) return false
  // Skip dropdowns / radios and fields that already have a custom input.
  const options = (schemaType as {options?: {list?: unknown[]}}).options
  if (options?.list && options.list.length) return false
  if ((schemaType as {components?: {input?: unknown}}).components?.input) return false
  return true
}

// Stable key per field: drop array item keys/indexes so every paragraph in a
// list shares the setting of its list.
function storageKey(path: Path): string {
  return STORAGE_PREFIX + path.filter((seg) => typeof seg === 'string').join('.')
}

function readStored(key: string): Dir | null {
  try {
    const v = window.localStorage.getItem(key)
    return v === 'ltr' || v === 'rtl' ? v : null
  } catch {
    return null
  }
}

function writeStored(key: string, dir: Dir | null) {
  try {
    if (dir) window.localStorage.setItem(key, dir)
    else window.localStorage.removeItem(key)
  } catch {
    // Storage unavailable: the switch still works for this session.
  }
}

function DirectionField(props: InputProps) {
  const defaultDir: Dir = isArabicPath(props.path) ? 'rtl' : 'ltr'
  const key = storageKey(props.path)
  const [dir, setDir] = useState<Dir>(() => readStored(key) ?? defaultDir)

  useEffect(() => {
    setDir(readStored(key) ?? defaultDir)
  }, [key, defaultDir])

  const choose = useCallback(
    (next: Dir) => {
      setDir(next)
      writeStored(key, next === defaultDir ? null : next)
    },
    [key, defaultDir],
  )

  return (
    <Flex gap={2} align="flex-start">
      <div style={{flex: 1, minWidth: 0}} dir={dir} className="wc-dir-field" data-wc-dir={dir}>
        {props.renderDefault(props)}
      </div>
      <Flex gap={1} style={{paddingTop: 3}} dir="ltr">
        <DirButton label="LTR" title="Left to right" active={dir === 'ltr'} onClick={() => choose('ltr')} />
        <DirButton label="RTL" title="Right to left (Arabic)" active={dir === 'rtl'} onClick={() => choose('rtl')} />
      </Flex>
    </Flex>
  )
}

function DirButton(props: {label: string; title: string; active: boolean; onClick: () => void}) {
  return (
    <Tooltip content={<Box padding={2}><Text size={1}>{props.title}</Text></Box>} placement="top" portal>
      <Button
        type="button"
        mode={props.active ? 'default' : 'ghost'}
        tone={props.active ? 'primary' : 'default'}
        fontSize={0}
        padding={2}
        text={props.label}
        aria-pressed={props.active}
        aria-label={props.title}
        onClick={props.onClick}
      />
    </Tooltip>
  )
}

// Makes the typed text follow the wrapper's direction even if an input sets
// its own text alignment.
const DIRECTION_CSS = `
.wc-dir-field[data-wc-dir="rtl"] input,
.wc-dir-field[data-wc-dir="rtl"] textarea { direction: rtl; text-align: right; }
.wc-dir-field[data-wc-dir="ltr"] input,
.wc-dir-field[data-wc-dir="ltr"] textarea { direction: ltr; text-align: left; }
`

let cssInjected = false
function ensureCss() {
  if (cssInjected || typeof document === 'undefined') return
  const el = document.createElement('style')
  el.setAttribute('data-wc-direction', '')
  el.textContent = DIRECTION_CSS
  document.head.appendChild(el)
  cssInjected = true
}

// Registered as form.components.input in sanity.config.ts.
export function DirectionInput(props: InputProps) {
  if (!isTypedTextField(props.schemaType)) return props.renderDefault(props)
  ensureCss()
  return <DirectionField {...props} />
}

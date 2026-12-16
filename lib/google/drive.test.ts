import { describe, expect, it } from 'vitest'
import { cleanFolderName, contactFolderName, engagementFolderName, folderUrl } from './drive'

describe('drive folder names', () => {
  it('prefixes the engagement code', () => {
    expect(engagementFolderName({ code: 'QOLA-UKEU-26', name: 'Qola UK and EU' })).toBe('QOLA-UKEU-26 - Qola UK and EU')
    expect(engagementFolderName({ code: null, name: 'Bright Fire app' })).toBe('Bright Fire app')
  })

  it('strips slashes and control characters and collapses spaces', () => {
    expect(cleanFolderName('  Yasin & Co / website \n build  ')).toBe('Yasin & Co website build')
    expect(cleanFolderName('   ')).toBe('Untitled')
    expect(cleanFolderName('x'.repeat(300))).toHaveLength(200)
  })

  it('names a contact folder, with the business name only when they have no account', () => {
    expect(contactFolderName({ name: 'Dave Smith', company: 'Smith Heating' }, false)).toBe('Smith Heating - Dave Smith')
    expect(contactFolderName({ name: 'Dave Smith', company: 'Smith Heating' }, true)).toBe('Dave Smith')
    expect(contactFolderName({ name: 'Dave Smith', company: null }, false)).toBe('Dave Smith')
    expect(contactFolderName({ name: 'Smith Heating', company: 'smith heating' }, false)).toBe('Smith Heating')
  })

  it('links to the folder', () => {
    expect(folderUrl('abc')).toBe('https://drive.google.com/drive/folders/abc')
  })
})

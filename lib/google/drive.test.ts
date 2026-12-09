import { describe, expect, it } from 'vitest'
import { cleanFolderName, engagementFolderName, folderUrl } from './drive'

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

  it('links to the folder', () => {
    expect(folderUrl('abc')).toBe('https://drive.google.com/drive/folders/abc')
  })
})

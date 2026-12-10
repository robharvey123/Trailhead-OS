import { describe, expect, it } from 'vitest'
import { geminiTranscriptText, nextStepToAction, parseGeminiDoc, type DocTab } from './gemini-notes'
import { parseActions } from './notes-actions'

const para = (text: string, style = 'NORMAL_TEXT', bullet = false) => ({
  paragraph: {
    elements: [{ textRun: { content: `${text}\n` } }],
    paragraphStyle: { namedStyleType: style },
    ...(bullet ? { bullet: { listId: 'l1' } } : {}),
  },
})

const notesTab: DocTab = {
  tabProperties: { title: 'Notes' },
  documentTab: {
    body: {
      content: [
        { paragraph: { elements: [{}], paragraphStyle: { namedStyleType: 'NORMAL_TEXT' } } },
        para('Acme - Pricing call', 'HEADING_2'),
        para('Invited Jane Doe Rob Harvey'),
        para('Attachments Acme - Pricing call'),
        para('Meeting records Transcript Recording'),
        para('Summary', 'HEADING_3'),
        para('The team agreed the UK price list and a trial order.'),
        para('Next steps', 'HEADING_3'),
        para('[Jane Doe] Share sales data: Send the monthly report by Friday.', 'NORMAL_TEXT', true),
        para('[Rob Harvey] Draft proposal: Outline listing fee options (EU and UK).', 'NORMAL_TEXT', true),
        para('Details', 'HEADING_3'),
        para('Pricing: Jane said margins are tight in convenience.', 'NORMAL_TEXT', true),
        para("You should review Gemini's notes to make sure they're accurate."),
        para('How is the quality of these specific notes? Take a short survey.'),
      ],
    },
  },
}

const transcriptTab: DocTab = {
  tabProperties: { title: 'Transcript' },
  documentTab: {
    body: {
      content: [
        para('Acme - Pricing call - Transcript', 'HEADING_2'),
        para('00:00:00', 'HEADING_3'),
        { paragraph: { elements: [{ textRun: { content: 'Rob Harvey: Morning.\u000bJane Doe: Hi Rob.\n' } }] } },
        para('Transcription ended after 00:21:06', 'HEADING_3'),
        para('This editable transcript was computer generated and might contain errors.'),
      ],
    },
  },
}

describe('parseGeminiDoc', () => {
  const { notesMd, transcript } = parseGeminiDoc({ tabs: [notesTab, transcriptTab] })

  it('keeps the sections and drops the header lines and footer', () => {
    expect(notesMd).toContain('## Summary')
    expect(notesMd).toContain('The team agreed the UK price list')
    expect(notesMd).toContain('- **Pricing:** Jane said margins')
    expect(notesMd).not.toMatch(/Invited|Meeting records|survey|review Gemini/)
  })

  it('turns Next steps into Actions that parseActions reads with owners', () => {
    const actions = parseActions(notesMd, new Date('2026-12-08T10:00:00Z'))
    expect(actions.map((a) => a.owner)).toEqual(['Jane Doe', 'Rob Harvey'])
    expect(actions[0].text).toBe('Share sales data: Send the monthly report by Friday')
    expect(actions[1].text).toBe('Draft proposal: Outline listing fee options EU and UK')
  })

  it('reads the transcript tab with timestamps and one speaker per line', () => {
    expect(transcript).toBe('[00:00:00]\nRob Harvey: Morning.\nJane Doe: Hi Rob.\n\nTranscription ended after 00:21:06')
  })

  it('handles a one-tab Doc with no transcript', () => {
    const one = parseGeminiDoc({ body: notesTab.documentTab!.body })
    expect(one.notesMd).toContain('## Actions')
    expect(one.transcript).toBeNull()
  })

  it('returns nulls for an empty Doc', () => {
    expect(parseGeminiDoc({ tabs: [{ tabProperties: { title: 'Notes' }, documentTab: { body: { content: [] } } }] })).toEqual({
      notesMd: null,
      transcript: null,
    })
    expect(geminiTranscriptText(null)).toBeNull()
  })
})

describe('nextStepToAction', () => {
  it('reads the older "Name will" wording', () => {
    expect(nextStepToAction('Jane Doe will send the price list.')).toBe('Send the price list (Jane Doe)')
  })
  it('leaves plain lines alone', () => {
    expect(nextStepToAction('Book the follow-up call.')).toBe('Book the follow-up call')
  })
})

import { expect, it } from 'vitest'
import { parseReaderDocument } from '../../../src/reader/doc'

it('preserves the image, caption, and destination of a Markdown image link', async () => {
  const source = 'Before [![Diagram](picture.png "Caption")](https://example.org) after.'
  const doc = await parseReaderDocument(new File([source], 'linked-image.md'))

  expect(doc.sections[0].blocks).toMatchObject([
    { type: 'paragraph', content: [{ type: 'text', text: 'Before ' }] },
    {
      type: 'figure',
      image: 'picture.png',
      alt: 'Diagram',
      caption: [{ type: 'text', text: 'Caption' }],
      body: [{ type: 'link', href: 'https://example.org', content: [{ type: 'text', text: 'Diagram' }] }],
    },
    { type: 'paragraph', content: [{ type: 'text', text: ' after.' }] },
  ])
  expect(doc.warnings).toEqual([])
})

it('keeps text around an image in a Markdown fragment link', async () => {
  const source = '[View ![Diagram](picture.png "Caption") here](#target)\n\n# Target'
  const doc = await parseReaderDocument(new File([source], 'linked-image-fragment.md'))
  const target = doc.references['#target']

  expect(target).toBeDefined()
  expect(doc.sections[0].blocks).toMatchObject([
    { type: 'paragraph', content: [{ type: 'reference', target, text: 'View ' }] },
    { type: 'figure', image: 'picture.png', body: [{ type: 'reference', target, text: 'Diagram' }] },
    { type: 'paragraph', content: [{ type: 'reference', target, text: ' here' }] },
  ])
  expect(doc.warnings).toEqual([])
})

it('preserves a formatted image and its surrounding label inside a Markdown link', async () => {
  const source = '[**View ![Diagram](picture.png "Caption") here**](https://example.org)'
  const doc = await parseReaderDocument(new File([source], 'formatted-linked-image.md'))
  const boldLink = (text: string) => ({
    type: 'link',
    href: 'https://example.org',
    content: [{ type: 'strong', content: [{ type: 'text', text }] }],
  })

  expect(doc.sections[0].blocks).toMatchObject([
    { type: 'paragraph', content: [boldLink('View ')] },
    {
      type: 'figure',
      image: 'picture.png',
      alt: 'Diagram',
      caption: [{ type: 'text', text: 'Caption' }],
      body: [boldLink('Diagram')],
    },
    { type: 'paragraph', content: [boldLink(' here')] },
  ])
  expect(doc.warnings).toEqual([])
})

it('filters both destinations of a formatted Markdown image link', async () => {
  const source = '[**![Diagram](ftp://example.org/picture.png "Caption")**](ftp://example.org/diagram)'
  const doc = await parseReaderDocument(new File([source], 'filtered-image-link.md'))

  expect(doc.sections[0].blocks).toMatchObject([
    {
      type: 'figure',
      image: undefined,
      alt: 'Diagram',
      caption: [{ type: 'text', text: 'Caption' }],
    },
  ])
  expect(doc.sections[0].blocks[0]).not.toHaveProperty('body')
})

it('keeps a linked Markdown image and its caption when the entire link is bold', async () => {
  const source = 'Before **see [![Diagram](picture.png "Caption")](https://example.org) here** after.'
  const doc = await parseReaderDocument(new File([source], 'bold-image-link.md'))

  expect(doc.sections[0].blocks).toMatchObject([
    {
      type: 'paragraph',
      content: [{ type: 'text', text: 'Before ' }, { type: 'strong', content: [{ type: 'text', text: 'see ' }] }],
    },
    {
      type: 'figure',
      image: 'picture.png',
      alt: 'Diagram',
      caption: [{ type: 'text', text: 'Caption' }],
      body: [
        {
          type: 'strong',
          content: [{ type: 'link', href: 'https://example.org', content: [{ type: 'text', text: 'Diagram' }] }],
        },
      ],
    },
    {
      type: 'paragraph',
      content: [{ type: 'strong', content: [{ type: 'text', text: ' here' }] }, { type: 'text', text: ' after.' }],
    },
  ])
  expect(doc.warnings).toEqual([])
})

it('keeps an unlinked Markdown image and its caption inside emphasis', async () => {
  const source = 'Before *![Diagram](picture.png "Caption")* after.'
  const doc = await parseReaderDocument(new File([source], 'emphasized-image.md'))

  expect(doc.sections[0].blocks).toMatchObject([
    { type: 'paragraph', content: [{ type: 'text', text: 'Before ' }] },
    {
      type: 'figure',
      image: 'picture.png',
      alt: 'Diagram',
      caption: [{ type: 'text', text: 'Caption' }],
    },
    { type: 'paragraph', content: [{ type: 'text', text: ' after.' }] },
  ])
  expect(doc.warnings).toEqual([])
})

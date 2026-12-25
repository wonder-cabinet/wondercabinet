import {defineType, defineField, defineArrayMember} from 'sanity'

// Singleton: wondercabinet.space/links, the Instagram link-in-bio page.
// Upcoming events list themselves (switch one off with "Hide from the links
// page" on the event). Projects and artists can be added from their own
// page with "Show on the links page". Everything else is edited here.
export const linksPage = defineType({
  name: 'linksPage',
  title: 'Links page',
  type: 'document',
  __experimental_actions: ['update', 'publish'], // no create/delete — singleton
  preview: {prepare: () => ({title: 'Links page (Instagram link in bio)'})},
  fields: [
    defineField({
      name: 'bio',
      title: 'Line under the name',
      description: 'Optional. Leave empty for "A multidisciplinary production and cultural space in Bethlehem, Palestine."',
      type: 'localeText',
    }),
    defineField({
      name: 'pinned',
      title: 'Pinned buttons (top of the page)',
      description: 'Shown above the events, in this order. Good for an open call or a one-off announcement.',
      type: 'array',
      of: [defineArrayMember({type: 'bioLink'})],
    }),
    defineField({name: 'showEvents', title: 'Show upcoming events', type: 'boolean', initialValue: true}),
    defineField({
      name: 'daysAhead',
      title: 'How far ahead to list events (days)',
      type: 'number',
      initialValue: 31,
      validation: (r) => r.min(1).max(365),
      hidden: ({document}) => (document as any)?.showEvents === false,
    }),
    defineField({
      name: 'highlightDays',
      title: 'Highlight events in the next … days',
      description: 'Events starting within this many days get a yellow panel and a tag (Today, Happening tomorrow, In 3 days). 0 turns it off.',
      type: 'number',
      initialValue: 5,
      validation: (r) => r.min(0).max(31),
      hidden: ({document}) => (document as any)?.showEvents === false,
    }),
    defineField({
      name: 'sections',
      title: 'Sections (below the events)',
      description: 'Each section has a heading and its buttons. Drag to reorder.',
      type: 'array',
      of: [
        defineArrayMember({
          type: 'object',
          name: 'linksSection',
          title: 'Section',
          fields: [
            defineField({name: 'title', title: 'Heading', type: 'localeString'}),
            defineField({name: 'note', title: 'Line under the heading', description: 'Optional, e.g. opening hours.', type: 'localeString'}),
            defineField({name: 'folded', title: 'Folded', description: 'Starts closed, as one button that opens (used for Press).', type: 'boolean', initialValue: false}),
            defineField({name: 'off', title: 'Switched off', description: 'Hides the whole section without deleting it.', type: 'boolean', initialValue: false}),
            defineField({name: 'links', title: 'Buttons', type: 'array', of: [defineArrayMember({type: 'bioLink'})]}),
          ],
          preview: {
            select: {title: 'title.en', links: 'links', off: 'off'},
            prepare: ({title, links, off}) => ({title: (off ? '(off) ' : '') + (title || '(no heading)'), subtitle: `${(links || []).length} buttons`}),
          },
        }),
      ],
    }),
  ],
})

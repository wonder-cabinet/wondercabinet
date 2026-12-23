import {defineType, defineField} from 'sanity'

// Singleton — the Contribute page at wondercabinet.space/contribute.
// Every text field is optional: the page shows built-in fallback text for
// anything left empty, so it never renders blank.
export const contributePage = defineType({
  name: 'contributePage',
  title: 'Contribute page',
  type: 'document',
  __experimental_actions: ['update', 'publish'], // no create/delete — singleton
  preview: {prepare: () => ({title: 'Contribute page'})},
  fields: [
    defineField({
      name: 'heading',
      title: 'Heading',
      description: 'Large title at the top of the page, e.g. "Contribute".',
      type: 'localeString',
    }),
    defineField({
      name: 'intro',
      title: 'Intro',
      description: 'One or two lines under the heading.',
      type: 'localeText',
    }),
    defineField({
      name: 'body',
      title: 'Main text',
      description: 'Why to give and what donations make possible. Separate paragraphs with a blank line.',
      type: 'localeText',
    }),
    defineField({
      name: 'everyOrgSlug',
      title: 'Every.org page name',
      description: 'The part after every.org/ in your Every.org link. Leave as the-wonder-cabinet unless it changes.',
      type: 'string',
      initialValue: 'the-wonder-cabinet',
    }),
    defineField({
      name: 'amounts',
      title: 'Suggested amounts (USD)',
      description: 'Up to five amounts shown as buttons. Every.org takes donations in US dollars.',
      type: 'array',
      of: [{type: 'number'}],
      validation: (r) => r.max(5),
    }),
    defineField({
      name: 'givingNote',
      title: 'Note under the donate button',
      description: 'Small print under the button, e.g. how donations are received and tax information.',
      type: 'localeText',
    }),
    defineField({
      name: 'otherWays',
      title: 'Other ways to give',
      description: 'Optional. e.g. bank transfer, gifts in kind, volunteering, partnerships. Separate paragraphs with a blank line.',
      type: 'localeText',
    }),
    defineField({
      name: 'contactEmail',
      title: 'Contact email for larger gifts and partnerships',
      type: 'string',
      initialValue: 'office@wondercabinet.space',
    }),
  ],
})

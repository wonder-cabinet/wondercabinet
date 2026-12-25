import {defineType, defineField} from 'sanity'

// One button on the /links page (the Instagram link-in-bio page).
// Point it at a page of the site (an event, project, artist or the
// Contribute page) or type any web address.
export const bioLink = defineType({
  name: 'bioLink',
  title: 'Link',
  type: 'object',
  fields: [
    defineField({
      name: 'page',
      title: 'Page of the site',
      description: 'Pick a page of the website. Leave empty to type a web address below instead.',
      type: 'reference',
      to: [{type: 'event'}, {type: 'project'}, {type: 'artist'}, {type: 'contributePage'}],
      weak: true,
    }),
    defineField({
      name: 'url',
      title: 'Web address',
      description: 'A full address (https://...) or a page of this site (/bar). Not needed when a page is picked above.',
      type: 'url',
      validation: (r) => r.uri({allowRelative: true, scheme: ['http', 'https', 'mailto']}),
    }),
    defineField({
      name: 'label',
      title: 'Button text',
      description: 'Optional when a page is picked: the page title is used.',
      type: 'localeString',
    }),
    defineField({
      name: 'off',
      title: 'Switched off',
      description: 'Hides this button without deleting it.',
      type: 'boolean',
      initialValue: false,
    }),
    defineField({
      name: 'highlight',
      title: 'Highlight',
      description: 'Shows the button filled in blue so it stands out.',
      type: 'boolean',
      initialValue: false,
    }),
    defineField({
      name: 'featured',
      title: 'Featured (large picture)',
      description: 'Shows the button large, with a big picture: the page picture, or the one below.',
      type: 'boolean',
      initialValue: false,
    }),
    defineField({
      name: 'image',
      title: 'Picture',
      description: 'Optional. For a featured button; a picked event or project uses its own cover when this is empty.',
      type: 'image',
      options: {hotspot: true},
      hidden: ({parent}) => !(parent as any)?.featured,
    }),
    defineField({name: 'showFrom', title: 'Show from', description: 'Optional.', type: 'date'}),
    defineField({name: 'showUntil', title: 'Show until', description: 'Optional. The button hides itself after this day.', type: 'date'}),
  ],
  validation: (r) =>
    r.custom((v: any) => (!v || v.page || v.url ? true : 'Pick a page or type a web address')),
  preview: {
    select: {label: 'label.en', url: 'url', pTitle: 'page.title.en', pName: 'page.name.en', pType: 'page._type', off: 'off', until: 'showUntil'},
    prepare: ({label, url, pTitle, pName, pType, off, until}) => ({
      title: (off ? '(off) ' : '') + (label || pTitle || pName || (pType === 'contributePage' ? 'Contribute' : '') || url || '(empty)'),
      subtitle: [pType ? `${pType === 'contributePage' ? 'Contribute page' : pType}` : url, until ? `until ${until}` : ''].filter(Boolean).join(' · '),
    }),
  },
})

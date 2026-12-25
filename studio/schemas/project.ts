import {defineType, defineField} from 'sanity'

export const project = defineType({
  name: 'project',
  title: 'Project',
  type: 'document',
  preview: {
    select: {titleEn: 'title.en', media: 'coverImage', year: 'year', role: 'wonderCabinetRole'},
    prepare({titleEn, media, year, role}) {
      return {title: titleEn || '(Untitled)', subtitle: [role, year].filter(Boolean).join(' · '), media}
    },
  },
  fields: [
    defineField({name: 'title', title: 'Title', type: 'localeString'}),
    defineField({name: 'slug', title: 'Slug', type: 'slug', options: {source: 'title.en'}}),
    defineField({name: 'subtitle', title: 'Subtitle', type: 'localeString'}),
    defineField({name: 'description', title: 'Description', type: 'localeText'}),
    defineField({
      name: 'shortDescription',
      title: 'Short description',
      description: 'One or two sentences, used on cards and lists.',
      type: 'localeText',
    }),
    defineField({
      name: 'type',
      title: 'Type',
      type: 'string',
      options: {
        list: ['Performance', 'Sound Art', 'Film', 'Video Game', 'Exhibition', 'Community Program', 'Publication', 'Residency'],
        layout: 'dropdown',
      },
    }),
    defineField({
      name: 'wonderCabinetRole',
      title: "Wonder Cabinet's Role",
      type: 'string',
      options: {list: ['Produced', 'Co-Produced', 'Commissioned', 'Presented', 'Hosted'], layout: 'radio'},
    }),
    defineField({
      name: 'status',
      title: 'Status',
      type: 'string',
      options: {list: ['In Development', 'Active', 'Ongoing', 'Completed'], layout: 'dropdown'},
    }),
    defineField({name: 'year', title: 'Year', type: 'number'}),
    defineField({
      name: 'showOnLinksPage',
      title: 'Show on the links page',
      description: 'Adds a button for this page to wondercabinet.space/links (the Instagram link in bio), under Projects.',
      type: 'boolean',
      initialValue: false,
    }),
    defineField({name: 'funders', title: 'Funders', type: 'array', of: [{type: 'string'}]}),
    defineField({name: 'partners', title: 'Partners', type: 'array', of: [{type: 'string'}]}),
    defineField({name: 'coverImage', title: 'Cover image', type: 'image', options: {hotspot: true}}),
    defineField({
      name: 'gallery',
      title: 'Gallery',
      type: 'array',
      of: [{type: 'image', options: {hotspot: true}}],
    }),
    defineField({
      name: 'artists',
      title: 'Artists',
      type: 'array',
      of: [{type: 'reference', to: [{type: 'artist'}]}],
    }),
    defineField({name: 'residency', title: 'Residency', type: 'reference', to: [{type: 'residency'}]}),
    defineField({name: 'parentProject', title: 'Parent project', type: 'reference', to: [{type: 'project'}]}),
    defineField({
      name: 'artworks',
      title: 'Artworks',
      type: 'array',
      of: [{type: 'reference', to: [{type: 'artwork'}]}],
    }),
    defineField({
      name: 'blocks',
      title: 'Page layout blocks',
      description: 'Freeform modular content blocks for the bespoke project page (text, image, two-column, full-bleed photo, poster, gallery, divider).',
      type: 'array',
      of: [
        {type: 'contentText'},
        {type: 'contentImage'},
        {type: 'contentTwoColumn'},
        {type: 'contentFullBleedPhoto'},
        {type: 'contentPoster'},
        {type: 'contentGallery'},
        {type: 'contentDivider'},
      ],
    }),
    defineField({name: 'notionId', title: 'Notion ID', type: 'string', hidden: true}),
  ],
})

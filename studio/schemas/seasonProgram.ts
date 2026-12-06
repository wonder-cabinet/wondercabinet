import {defineType, defineField} from 'sanity'

// A named programme that groups everything happening across a season
// (e.g. "Winter Program 2026-27", Dec 3 – Feb 6). The homepage shows the
// current/upcoming one as its own section: the events listed here are
// grouped by week (Week 01, Week 02 …, counted from the start date) and
// styled after the programme's posters. Membership is automatic (every
// event that starts inside the date range); individual events can be left
// out with "Left out of this program".
export const seasonProgram = defineType({
  name: 'seasonProgram',
  title: 'Season Program',
  type: 'document',
  fields: [
    defineField({
      name: 'title',
      title: 'Title',
      description: 'e.g. "Winter Program 2026-27" / "برنامج الشتاء ٢٠٢٦".',
      type: 'localeString',
      validation: (r) => r.required(),
    }),
    defineField({name: 'slug', title: 'Slug', type: 'slug', options: {source: 'title.en'}}),
    defineField({
      name: 'startDate',
      title: 'First day',
      description: 'Week 01 is the Monday-to-Sunday week that contains this date.',
      type: 'date',
      validation: (r) => r.required(),
    }),
    defineField({
      name: 'endDate',
      title: 'Last day',
      description: 'The section stays on the homepage until this date has passed.',
      type: 'date',
      validation: (r) => r.required(),
    }),
    defineField({
      name: 'heroTitleAr',
      title: 'Arabic headline',
      description: 'The big calligraphy headline in the section header, one line of text per row (leave blank for the Winter Program wording).',
      type: 'text',
      rows: 3,
    }),
    defineField({name: 'description', title: 'Description', type: 'localeText'}),
    defineField({
      name: 'excludedEvents',
      title: 'Left out of this program',
      description: 'Every event that starts between the first and last day is part of the program automatically. Add an event here only to keep it out (e.g. a recurring radio show).',
      type: 'array',
      of: [{type: 'reference', to: [{type: 'event'}]}],
    }),
  ],
  orderings: [{title: 'Start date, newest first', name: 'startDesc', by: [{field: 'startDate', direction: 'desc'}]}],
  preview: {
    select: {title: 'title.en', start: 'startDate', end: 'endDate'},
    prepare: ({title, start, end}) => ({title: title || 'Season Program', subtitle: [start, end].filter(Boolean).join(' → ')}),
  },
})

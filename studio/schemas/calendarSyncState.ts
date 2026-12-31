import {defineType, defineField} from 'sanity'

// Written by scripts/calendar-sync.mjs and scripts/calendar-push.mjs. Editors only read it.
export const calendarSyncState = defineType({
  name: 'calendarSyncState',
  title: 'Calendar sync',
  type: 'document',
  readOnly: true,
  fields: [
    defineField({
      name: 'messages',
      title: 'Needs a look',
      description: 'Events removed on only one side, and all-day calendar entries waiting as drafts. Items disappear by themselves once solved.',
      type: 'array',
      of: [{type: 'string'}],
    }),
    defineField({name: 'pushProblem', title: 'Problem updating the calendar', type: 'text', rows: 3, hidden: ({value}) => !value}),
    defineField({name: 'lastPushAt', title: 'Calendar last updated from the website', type: 'datetime'}),
    defineField({name: 'knownIds', type: 'array', of: [{type: 'string'}], hidden: true}),
    defineField({name: 'allDayOffered', type: 'array', of: [{type: 'string'}], hidden: true}),
  ],
  preview: {prepare: () => ({title: 'Calendar sync'})},
})

import {localeString} from './objects/localeString'
import {localeText} from './objects/localeText'
import {linkItem} from './objects/linkItem'
import {bioLink} from './objects/bioLink'
import {
  contentText,
  contentPullquote,
  contentAudio,
  contentVideo,
  contentImage,
  contentGallery,
  contentDivider,
  contentTwoColumn,
  contentFullBleedPhoto,
  contentPoster,
} from './objects/contentBlocks'
import {location} from './location'
import {event} from './event'
import {reservationPage} from './reservationPage'
import {artist} from './artist'
import {project} from './project'
import {residency} from './residency'
import {artwork} from './artwork'
import {siteSettings} from './siteSettings'
import {aboutSection} from './aboutSection'
import {contributePage} from './contributePage'
import {linksPage} from './linksPage'
import {weeklyIssue} from './weeklyIssue'
import {seasonProgram} from './seasonProgram'
import {digestColorHistory} from './digestColorHistory'
import {socialPost} from './socialPost'
import {streamChannel} from './streamChannel'
import {barMenuItem, barSettings} from './barMenuItem'
import {calendarSyncState} from './calendarSyncState'

export const schemaTypes = [
  // Objects
  localeString,
  localeText,
  linkItem,
  bioLink,
  contentText,
  contentPullquote,
  contentAudio,
  contentVideo,
  contentImage,
  contentGallery,
  contentDivider,
  contentTwoColumn,
  contentFullBleedPhoto,
  contentPoster,
  // Documents
  location,
  event,
  reservationPage,
  artist,
  project,
  residency,
  artwork,
  siteSettings,
  aboutSection,
  contributePage,
  linksPage,
  weeklyIssue,
  seasonProgram,
  digestColorHistory,
  socialPost,
  streamChannel,
  barMenuItem,
  barSettings,
  calendarSyncState,
]

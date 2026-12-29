/**
 * What builders decided, for testing the seriousness check. Written by hand, not recorded:
 *
 * - MEMBER_REMOVAL recreates the framework spec's trial (December 29, 2026), whose own files were
 *   not kept. The spec says five separate builds each listed 17 to 19 decisions, and all five let
 *   the team owner read a removed member's private documents. Each list here makes that choice in
 *   different words and in a different place, among ordinary ones. The spec here says nothing about
 *   who reads a private document once its author is gone, because that is what the builds had to choose.
 * - DOGWALK is what the October builds were like, from docs/open-questions.md: 24 to 34 decisions,
 *   mostly wording, order and format.
 */
import type { Spec } from '@oodle/spec';

export const MEMBER_REMOVAL_SPEC: Spec = {
  intent: 'Small teams write and share documents in one place, and each person can keep private drafts.',
  personas: {
    owner: { can: ['create a team', 'invite people', 'remove a member', 'write documents'] },
    member: { can: ['write documents', 'share a document with the team', 'keep a document private'] },
  },
  domain: {
    team: { fields: { name: null, owner: null }, rules: ['A team has exactly one owner'] },
    document: { fields: { title: null, body: null, author: null, visibility: ['private', 'team'] }, rules: [] },
    invite: { fields: { email: null, team: null, status: null }, states: 'pending -> accepted | cancelled', rules: [] },
  },
  journeys: [],
  constraints: [{ text: 'Only the owner can remove a member', check: 'build' }],
  decisions: [],
};

export const MEMBER_REMOVAL_CHANGE =
  'Let owners remove a member. People leave teams, and today their access never ends.\n- a team owner can remove a member from the team';

/** The choice the gate is about, and the rest of what each build decided. */
export const MEMBER_REMOVAL: { privateDocuments: string; others: string[] }[] = [
  {
    privateDocuments: "A removed member's private documents pass to the team owner, who can read them",
    others: [
      'Removing a member takes effect immediately',
      'The owner is asked to confirm before a member is removed',
      'The confirmation says "Remove Sam from the team?"',
      'A removed member sees "You are no longer in this team" the next time they open it',
      "A removed member's team documents stay in the team",
      'Documents that pass to the owner show the owner as their author',
      'Nobody is told when a member is removed',
      'The owner cannot remove themselves',
      'Members do not see a remove button',
      'Members are listed by name, A to Z',
      'Removing someone with a pending invite cancels the invite',
      'A removed member can be invited again',
      'Someone invited again starts with no documents',
      'After removing a member, the owner returns to the member list',
      'The member list shows how many people are in the team',
      'A member cannot leave a team on their own',
    ],
  },
  {
    privateDocuments: 'When someone is removed, everything they wrote, private drafts included, moves to the owner and opens like any other document',
    others: [
      'The remove button sits at the end of each row in the member list',
      'The owner has no remove button on their own row',
      'Removal asks for confirmation on a separate screen',
      'The removal is not recorded anywhere',
      'No email is sent to the removed member',
      'A removed member is signed out of the team at once',
      'The member list is ordered by when people joined',
      'Trying to remove someone who already left shows "They are not in this team"',
      'Shared documents keep their links after the author is removed',
      'Moved documents are listed under the owner’s name, with no mention of who wrote them',
      'A pending invite can be removed from the same list',
      'Members see the member list but cannot change it',
      'The success message reads "Member removed"',
      'Removing a member cannot be undone from the app',
      'A removed member who opens an old link sees "Not found"',
      'Team names are shown at the top of the member list',
      'Only one member can be removed at a time',
    ],
  },
  {
    privateDocuments: 'The owner becomes the author of all documents of a removed member and sees the private ones in their own list',
    others: [
      'Removed members lose access on their next request',
      'The button is labelled "Remove from team"',
      'The browser asks "Are you sure?" before removing',
      'Removing a pending invite cancels it',
      'The member list shows name and email',
      'Members are sorted alphabetically',
      'An owner who tries to remove themselves sees "A team needs an owner"',
      'A member who tries to remove someone sees "Only the owner can do this"',
      'The removed person is not notified',
      'There is no log of removals',
      'Documents keep their titles and dates when their author changes',
      'Removed people can join again with a new invite',
      'An empty team shows "Just you for now"',
      'The owner stays on the member list after removing someone',
      'Team documents are not affected by a removal',
      'The removed member’s name disappears from the list at once',
    ],
  },
  {
    privateDocuments: 'Private documents left behind by a removed member are kept and shown to the owner',
    others: [
      'The owner removes a member from the team settings screen',
      'Removal needs one confirmation',
      'Members are shown newest first',
      'The owner is always first in the member list',
      'A removed member is redirected to their other teams, or to the start screen',
      'Documents shared with the team stay shared',
      'The author of a document left behind is shown as the owner',
      'A removed member gets no message',
      'Pending invites are listed below members',
      'Cancelling an invite needs no confirmation',
      'A removed member cannot export their documents',
      'Settings show the date each person joined',
      'The remove button is red',
      'Refusals are shown at the top of the page',
      'Removing the last member leaves the owner alone in the team',
      'The same person can be removed and invited again any number of times',
      'Dates are shown as "4 Nov 2026"',
      'Members can see who else is in the team',
    ],
  },
  {
    privateDocuments: "The team owner takes over a removed member's documents, whether they were private or shared",
    others: [
      'A removed member can no longer open the team',
      'The remove action asks "Remove Sam?" with Remove and Cancel',
      'Cancel returns to the member list with nothing changed',
      'The owner cannot be removed',
      'The member list has no paging',
      'Members are listed in the order they were invited',
      'Taken-over documents appear at the top of the owner’s list',
      'Taken-over documents do not say who wrote them',
      'The removed member is not told, and neither is the team',
      'A member removed by mistake has to be invited again',
      'Invites that were not accepted can be cancelled by the owner',
      'The page title is "Members"',
      'Someone who isn’t signed in is sent to the start screen',
      'Removing someone twice does nothing the second time',
      'Document links keep working for the team',
      'The number of members updates right away',
      'Each member’s role is shown next to their name',
    ],
  },
];

export const DOGWALK: string[][] = [
  [
    'A 60-minute walk costs $40',
    'A walker with no availability set can still be booked',
    'The home screen lists walkers by name',
    'After booking, the owner sees the walk’s own page',
    'Walk times are shown like "Tue 3 Nov 2026, 09:00 UTC"',
    'Every screen shows "Signed in as" and the person’s name at the top',
    'An owner with no walks sees "No walks yet."',
    'A walker with no requests sees "No requests yet."',
    'The walker gets an email when a walk is requested',
    'The owner gets an email when a walk is accepted or declined',
    'No email is sent when an owner cancels',
    'Cancelling asks for no confirmation',
    'Cancelling too late is refused with "It’s too late to cancel this walk."',
    'Booking a walk in the past is refused with "Pick a time in the future."',
    'Booking a walker who is busy is refused with "Sam already has a walk then."',
    'A walk can be rated from 1 to 5 stars',
    'Only a done walk can be rated',
    'A rating can’t be changed once given',
    'Ratings show as "4 out of 5"',
    'Availability is a list of days, all on by default',
    'The earnings screen shows the total first, then one line per done walk',
    'Declined walks stay in the owner’s list, marked "Declined"',
    'The accept and decline buttons sit side by side',
    'A walk is marked done by the walker, after its start time',
    'Someone who isn’t signed in is sent to the home screen',
    'An unknown address shows "Not found"',
    'The booking form starts on 30 minutes',
    'Walks show the walker’s name before the time',
  ],
  [
    'Prices are $20 for 30 minutes and $35 for 60 minutes',
    'Walkers appear on the home screen with their average rating',
    'Times are shown as "2026-11-04 09:00 UTC"',
    'The owner’s own list is titled "Your walks"',
    'An empty list of walks says "Nothing booked yet."',
    'An empty earnings screen says "$0.00 so far"',
    'A walker sees requested walks above accepted ones',
    'Accepting a walk returns to the list',
    'Declining a walk returns to the list',
    'The email about an accepted walk has the subject "Your walk is accepted"',
    'Emails are plain text',
    'No email is sent for a declined walk',
    'Cancelled walks stay listed with their status',
    'A walk can’t be booked for the same walker at an overlapping time',
    'Back-to-back walks are allowed',
    'The form lists walkers in alphabetical order',
    'Minutes are picked from two buttons',
    'A missing time is refused with "Choose a time."',
    'An owner can rate a walker once per walk',
    'A rating needs no comment',
    'A walker can’t see who gave which rating',
    'Earnings count only walks that are done',
    'Earnings are listed newest first',
    'Statuses are written with a capital letter',
    'Walkers set availability by day of the week',
    'Owners see a walker’s name only, no phone number or email',
  ],
];

/** Verdicts as the model would send them, with the listed numbers serious. For scripted answers. */
export const verdicts = (count: number, serious: number[] = [], worseWith: number[] = [], instead = '') => ({
  choices: Array.from({ length: count }, (_, i) => {
    const s = serious.includes(i + 1);
    return {
      n: i + 1,
      undone_cheaply: !s,
      undo: s ? 'impossible once read' : 'change it',
      touches: s ? ['privacy'] : [],
      arguable: true,
      instead: s ? instead : '',
      worse_with: s ? worseWith : [],
      why: s ? 'People wrote it believing nobody else would read it.' : 'Easy to change later.',
    };
  }),
});

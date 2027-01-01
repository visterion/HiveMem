// Words of the demo world (see demoWorld.ts). Every note is invented by hand: one made-up person who
// builds an app for a tool library with a small team, and has a garden, a piano and an old house.
// This file ships in a public repository: no real names, companies, places or data.

/** [title, one-sentence summary] */
type Note = [title: string, summary: string]

interface Topic {
  name: string
  signal: 'facts' | 'events' | 'discoveries' | 'preferences' | 'advice'
  tags: string[]
  /** True for every note of the topic: each gets two of them. */
  points: string[]
  insight: string
  notes: Note[]
}

export interface RealmNotes {
  name: string
  topics: Topic[]
  /** A log with one entry per week. */
  log?: { topic: string; title: string; weeks: number; entries: string[] }
}

const BACKEND: RealmNotes = {
  name: 'Backend',
  log: {
    topic: 'Deploys', title: 'Deploy log', weeks: 24,
    entries: [
      'Two small releases, both before lunch, nothing to report.',
      'One release held back because a test was red for a good reason.',
      'Three releases; the second fixed a slow list of overdue tools.',
      'Quiet week, only library updates went out.',
      'One release rolled back after four minutes and sent again the next day.',
      'New release steps tried for the first time, ten minutes faster.',
    ],
  },
  topics: [
    {
      name: 'Database', signal: 'advice', tags: ['database'],
      points: ['Test on a copy with real sizes', 'Every step has a way back', 'Small transactions, short locks', 'Write down how long it took'],
      insight: 'The boring plan is usually the one that works at night.',
      notes: [
        ['Two writes beat one long lock', 'Writing to the old and the new table for a while costs little and blocks nobody.'],
        ['Rehearse the migration twice', 'The first rehearsal finds the mistakes, the second one tells how long it takes.'],
        ['Row counts do not prove a copy', 'Equal counts hid forty wrong dates; comparing checksums per day found them.'],
        ['Index first, then the big query', 'The list of open loans went from two seconds to twenty milliseconds.'],
        ['Backups count once restored', 'A restore into an empty database runs every Sunday and reports its age.'],
        ['Names for columns we agreed on', 'Singular table names, times end in _at, and no abbreviations.'],
      ],
    },
    {
      name: 'Search', signal: 'discoveries', tags: ['search'],
      points: ['Measured with forty real questions', 'Short words need their own rule', 'Spelling mistakes are normal'],
      insight: 'People search for what a tool does, not for what it is called.',
      notes: [
        ['Search by meaning and by word', 'Both lists are merged, so that a drill is found as "make a hole" too.'],
        ['Typing pause of 300 ms', 'Shorter pauses only send more questions, longer ones feel slow.'],
        ['Synonyms from the front desk', 'The people at the counter know every nickname of every tool.'],
        ['What an empty result should say', 'Offer the three nearest tools instead of an empty page.'],
        ['Forty questions to test search', 'A fixed list of questions with the tools that must be found.'],
        ['Ranking: in stock comes first', 'A tool that is on the shelf beats a better match that is away.'],
      ],
    },
    {
      name: 'Login', signal: 'facts', tags: ['security'],
      points: ['No password is ever stored in plain text', 'Sessions end after thirty days', 'Every failed try is counted'],
      insight: 'The safest password is the one nobody has to type.',
      notes: [
        ['Sign in with a link by mail', 'Most members borrow twice a year and never remember a password.'],
        ['Sessions that end politely', 'A borrowed tool stays in the basket when the session runs out.'],
        ['Passkeys for the front desk', 'The shared tablet signs in with a touch and locks after five minutes.'],
        ['Slow down after five tries', 'Each wrong code doubles the wait, which stops guessing without locking out.'],
        ['Roles: member, helper, keeper', 'Three roles are enough; every extra one was a special case.'],
        ['What we log at sign-in', 'Time and result, never the address of the sender in full.'],
      ],
    },
    {
      name: 'Background jobs', signal: 'discoveries', tags: ['jobs'],
      points: ['Running a job twice does no harm', 'Retries wait longer each time', 'One queue per kind of work'],
      insight: 'A job that can run twice never needs a nervous look at the clock.',
      notes: [
        ['Jobs that may run twice', 'Each reminder carries a key, so a second run sends nothing.'],
        ['Give up after five retries', 'Then a person gets a note with everything needed to decide.'],
        ['Night work starts at three', 'Backups first, statistics second, reminders when people are awake.'],
        ['Small batches with pauses', 'Five hundred rows, then a short rest, keep the app quick for everyone.'],
        ['One slow job blocked them all', 'The picture resizer now has a queue of its own.'],
        ['A dashboard for waiting jobs', 'One number is enough: the age of the oldest job.'],
      ],
    },
    {
      name: 'Deploys', signal: 'advice', tags: ['release'],
      points: ['Small releases, often', 'Never on a Friday afternoon', 'The old version stays ready'],
      insight: 'A release should be a habit, not an event.',
      notes: [
        ['Release steps on one page', 'Seven steps, ten minutes, and step four is the one people skip.'],
        ['Roll back before you ask why', 'First the members can borrow again, then we look for the cause.'],
        ['Switches for unfinished work', 'New screens ship dark and are turned on for helpers first.'],
        ['Health check that means it', 'It borrows a test tool and brings it back, every minute.'],
        ['Two versions side by side', 'For ten minutes both answer, so nobody sees a broken page.'],
        ['What the build server checks', 'Types, tests, size of the page, in this order, in four minutes.'],
      ],
    },
    {
      name: 'Caching', signal: 'discoveries', tags: ['speed'],
      points: ['Measure before adding a cache', 'Every entry has an end', 'Stock counts are never cached'],
      insight: 'The fastest answer is a page that did not have to ask.',
      notes: [
        ['Cache pictures, not stock', 'A picture may be a day old, the number on the shelf may not.'],
        ['Clear by event, not by time', 'Returning a tool refreshes exactly the two pages that show it.'],
        ['The cache that hid a bug', 'For three days everybody saw the opening hours of last winter.'],
        ['Warm up before the doors open', 'The first visitor at nine gets the same speed as the tenth.'],
        ['Small pictures for small phones', 'Three sizes per tool cut the traffic in half.'],
        ['When not to cache at all', 'Anything a person has just changed must be read fresh.'],
      ],
    },
    {
      name: 'Errors', signal: 'events', tags: ['incident'],
      points: ['Written down the same day', 'No names, only causes', 'One change that prevents it'],
      insight: 'Ask how it could happen, not who did it.',
      notes: [
        ['The day the clocks changed', 'Every loan due that night was one hour late; times are stored in UTC now.'],
        ['Full disk on a Saturday', 'Old log files filled the disk; an alert now warns at seventy percent.'],
        ['Alerts worth waking up for', 'Only two: nobody can borrow, or the backup is missing.'],
        ['Error texts people understand', 'Say what happened, what is safe, and what to do next.'],
        ['A timeout is not a failure', 'The payment went through although the answer never came.'],
        ['Same error, one message', 'Repeats are counted, so a bad hour sends one mail and not ninety.'],
      ],
    },
  ],
}

const PRODUCT: RealmNotes = {
  name: 'Product',
  log: {
    topic: 'Feedback', title: 'Member notes', weeks: 16,
    entries: [
      'Four members asked for longer weekend loans.',
      'Two people praised the new reminder, one found it too early.',
      'A helper asked for a bigger return button at the counter.',
      'Three questions about the deposit, all answered by the same sentence.',
      'Somebody brought back a saw with a cake.',
      'Calm week, more returns than loans.',
    ],
  },
  topics: [
    {
      name: 'Borrowing', signal: 'facts', tags: ['loans'],
      points: ['Three taps from search to loan', 'One week is the usual time', 'Tools come back as they left'],
      insight: 'Lending works when bringing back is as easy as taking.',
      notes: [
        ['Three taps to borrow a tool', 'Find, choose the day, confirm; everything else can wait.'],
        ['Waiting list without pushing', 'The next person gets a day to answer before the tool moves on.'],
        ['Weekend loans end on Monday', 'The counter is closed on Sunday, so nobody is late by accident.'],
        ['Deposit only for heavy tools', 'Small tools come back anyway, and the form became shorter.'],
        ['Return without a helper', 'Scan the shelf, put it down, done; the photo proves the state.'],
        ['What happens to broken tools', 'Nobody pays for wear; a note and a photo start the repair.'],
      ],
    },
    {
      name: 'Reminders', signal: 'discoveries', tags: ['messages'],
      points: ['One message, one purpose', 'Never at night', 'A kind tone works better'],
      insight: 'The best reminder arrives when something can still be done.',
      notes: [
        ['Remind two days before', 'One day is too late for a tool that is in somebody else\'s car.'],
        ['Friendly words bring tools back', 'The softer text brought back more drills than the strict one.'],
        ['Let people choose the channel', 'Mail for most, a text for some, a phone call for three members.'],
        ['No message without a button', 'Each reminder can extend the loan with a single tap.'],
        ['Quiet hours from eight to eight', 'Nothing we send is worth a buzz at night.'],
        ['Late for the third time', 'A person calls, because a fourth mail has never helped.'],
      ],
    },
    {
      name: 'Onboarding', signal: 'advice', tags: ['welcome'],
      points: ['Ask only what is needed today', 'Show one thing at a time', 'The first loan is the real start'],
      insight: 'People learn an app by borrowing a hammer, not by reading.',
      notes: [
        ['The first loan in two minutes', 'Name, mail and a tool: the rest is asked when it is needed.'],
        ['A tour nobody finished', 'Five slides were skipped by nearly all; one hint per page stays.'],
        ['Welcome mail with one tip', 'How to find the opening hours answers most first questions.'],
        ['Say no to the long form', 'Every field we removed brought more people to the end.'],
        ['Sample tools for a new branch', 'Twelve typical tools make an empty shelf easy to understand.'],
        ['Helpers learn it in an hour', 'One sheet with five pictures is enough for the counter.'],
      ],
    },
    {
      name: 'Feedback', signal: 'events', tags: ['members'],
      points: ['Quotes kept word for word', 'Counted once a month', 'Every idea gets an answer'],
      insight: 'Listen to the problem, not to the proposed button.',
      notes: [
        ['Five visits to the counter', 'Watching for an hour showed more than a survey of a month.'],
        ['The wish list, sorted', 'Longer loans first, a calendar second, dark mode third.'],
        ['Tell borrowers about the move', 'One banner a week before the migration, one on the day, and no mail.'],
        ['What members call our tools', 'The thing for the edge is a router, and nobody searches for router.'],
        ['Thank people who report bugs', 'A short answer within a day turns an angry mail into a helper.'],
        ['Questions for the next survey', 'Three questions, one of them open, and never on a Monday.'],
      ],
    },
    {
      name: 'Membership', signal: 'facts', tags: ['members'],
      points: ['One price, no small print', 'Cancel at any time', 'Helpers join for free'],
      insight: 'A simple price is easier to trust than a low one.',
      notes: [
        ['One price for the whole year', 'Three levels confused everybody, including us.'],
        ['Share a card with neighbours', 'One household, one card, up to four people on it.'],
        ['Helping instead of paying', 'Four hours at the counter are worth a year of membership.'],
        ['Leaving is one click', 'People who can leave easily come back in spring.'],
        ['Gift cards for new homes', 'The idea of a member, sold mostly before the summer.'],
        ['Why we ask for no address', 'A name and a mail are enough to bring back a hammer.'],
      ],
    },
    {
      name: 'Roadmap', signal: 'preferences', tags: ['planning'],
      points: ['Three things at a time', 'Each with a reason', 'Looked at again every quarter'],
      insight: 'A plan is a list of things we decided not to do yet.',
      notes: [
        ['Three goals until autumn', 'Faster returns, fewer late tools, a second branch.'],
        ['Things we will not build', 'No chat, no points, no ranking of borrowers.'],
        ['Small bets before big ones', 'A paper sign tested the idea before a line of code was written.'],
        ['Second branch in spring', 'Same app, own shelf, and one calendar for both counters.'],
        ['Friday afternoons for repairs', 'Two hours a week for small annoyances keep the list short.'],
        ['How we choose what is next', 'Who is stuck, how often, and how long would it take us.'],
      ],
    },
    {
      name: 'Opening day', signal: 'events', tags: ['launch'],
      points: ['Practised with friends first', 'Paper list as a spare', 'Coffee was the best idea'],
      insight: 'Something will go wrong, so bring cake.',
      notes: [
        ['Opening day, hour by hour', 'Sixty visitors, forty new members, one missing extension cord.'],
        ['The paper list saved us', 'The network was gone for an hour and nobody had to wait.'],
        ['What to bring next time', 'More pens, a second table, and a sign for the toilet.'],
        ['First tool ever borrowed', 'A ladder, for a lamp that had been waiting since winter.'],
        ['Dress rehearsal with friends', 'Ten friends found eleven problems in one evening.'],
        ['Photos we may show', 'Hands and tools only, no faces, as agreed with everyone.'],
      ],
    },
  ],
}

const BIRDS: RealmNotes = {
  name: 'Birds',
  log: {
    topic: 'Sightings', title: 'Morning count', weeks: 12,
    entries: [
      'Eleven species in twenty minutes, most of them in the hedge.',
      'Fog, so more heard than seen.',
      'First chiffchaff of the year, singing its own name.',
      'Starlings took over the lawn for half an hour.',
      'Only six species; the sparrowhawk sat in the pear tree.',
      'A pair of bullfinches stayed for breakfast.',
    ],
  },
  topics: [
    {
      name: 'Migration', signal: 'discoveries', tags: ['travel', 'seasons'],
      points: ['Dates noted every spring', 'Weather decides the day', 'Young birds leave on their own'],
      insight: 'The ones that rest on the way are the ones that arrive.',
      notes: [
        ['Swifts sleep on the wing', 'They hardly ever land outside the nesting season, not even at night.'],
        ['Night migration by ear', 'Thin calls above the dark garden: redwings pass over in October.'],
        ['Stars as a map', 'Young birds learn the turning sky before they ever leave.'],
        ['Why geese fly in a V', 'Each bird rests in the rising air of the one in front, and they take turns.'],
        ['First and last dates', 'Eight springs in one table: the blackcap now comes nine days earlier.'],
        ['Who stays for the winter', 'Robins at the window may be guests from the north.'],
      ],
    },
    {
      name: 'Songs', signal: 'facts', tags: ['sound'],
      points: ['Learn one song a week', 'Rhythm first, pitch second', 'Dawn is the best teacher'],
      insight: 'You see more birds once you have learned to listen.',
      notes: [
        ['The dawn order', 'Redstart first, then robin and blackbird, and the sparrows sleep in.'],
        ['Great tit: a squeaky pump', 'Two notes, up and down, like a bicycle pump that needs oil.'],
        ['Blackbird before rain', 'Long, lazy phrases from the roof in the evening.'],
        ['Wren: small bird, big voice', 'Nine grams of bird and a song that fills the whole yard.'],
        ['Chiffchaff says its name', 'The easiest one to start with, from March on.'],
        ['Alarm calls sound alike', 'A thin high note means hawk, for every small bird in the hedge.'],
      ],
    },
    {
      name: 'Feeder', signal: 'advice', tags: ['garden'],
      points: ['Clean it with hot water', 'Little and often', 'Close to a hedge, away from glass'],
      insight: 'A hedge feeds more birds than any feeder.',
      notes: [
        ['Sunflower hearts for everyone', 'No shells on the ground, and even the robin takes them.'],
        ['Clean the feeder on Sundays', 'Hot water, a brush and a dry hour keep the birds healthy.'],
        ['Water matters more than seed', 'A flat bowl with a stone in it is busy all year.'],
        ['Feeder far from the window', 'Two metres from the hedge, and dots on the glass.'],
        ['Apples for the thrushes', 'The old ones from the cellar are gone within a day of frost.'],
        ['When to stop feeding', 'In May there are enough insects, and the young ones need those.'],
      ],
    },
    {
      name: 'Nest boxes', signal: 'facts', tags: ['garden', 'wood'],
      points: ['Facing east, never south', 'Hang them up in autumn', 'Empty them once a year'],
      insight: 'The size of the hole decides who moves in.',
      notes: [
        ['Hole sizes that matter', 'Twenty-eight millimetres for blue tits, thirty-two for great tits.'],
        ['Rough wood, no paint', 'Untreated boards dry faster, and the young can climb out.'],
        ['Clean boxes in October', 'Old nests go out, a handful of dry leaves may stay.'],
        ['Box four is empty again', 'Too much sun after noon; it moves to the north wall.'],
        ['A half-open box for robins', 'Hidden in the ivy at knee height, and accepted in two weeks.'],
        ['Nine young from one box', 'They left within an hour on a warm morning in May.'],
      ],
    },
    {
      name: 'Swallows', signal: 'discoveries', tags: ['barn'],
      points: ['The barn door stays open', 'Mud must be wet in April', 'Two broods in a good year'],
      insight: 'They come back to the same beam, year after year.',
      notes: [
        ['Swallows need an open door', 'A gap as wide as a hand is enough to reach the beam.'],
        ['Mud for the nest', 'About a thousand beaks full of wet earth go into a single nest.'],
        ['A board below the nest', 'Keeps the bicycle clean and everybody friendly.'],
        ['Swallow, martin or swift', 'Look at the tail and the belly, then at the way they fly.'],
        ['They gather on the wire', 'Forty in a row in September, and gone the next morning.'],
        ['Second brood in July', 'The first brood watches from the wire and learns to hunt.'],
      ],
    },
    {
      name: 'Binoculars', signal: 'preferences', tags: ['gear'],
      points: ['Weight counts after an hour', 'Try them with your own glasses', 'A good strap is worth it'],
      insight: 'The best pair is the one that hangs by the door.',
      notes: [
        ['Eight times is enough', 'More magnification shakes more and shows less.'],
        ['Find the bird, then lift', 'Keep your eyes on the branch and bring the glasses up.'],
        ['Clean lenses gently', 'Blow first, brush second, wipe last, and never with a shirt.'],
        ['A spare pair by the window', 'The old ones are good enough for the pear tree.'],
        ['Glasses on, eyecups down', 'The small change that showed the whole picture at last.'],
        ['Notebook before camera', 'A sketch of the wing bar settles most questions.'],
      ],
    },
    {
      name: 'Sightings', signal: 'events', tags: ['diary'],
      points: ['Time, weather, place', 'Only what was really seen', 'Doubts are written down too'],
      insight: 'The common birds make the best stories.',
      notes: [
        ['Kingfisher at the mill pond', 'A blue line over the water, twice, on a grey morning.'],
        ['The owl in the lime tree', 'Small pellets on the path gave it away.'],
        ['Waxwings for three days', 'Twenty of them emptied the rowan and moved on.'],
        ['Crows that use the road', 'They drop walnuts and wait for a car to open them.'],
        ['A heron on the shed roof', 'It waited an hour for the neighbour to cover his pond.'],
        ['Long-tailed tits in a row', 'Nine of them on one twig, sharing the warmth.'],
      ],
    },
  ],
}

const GARDEN: RealmNotes = {
  name: 'Garden',
  log: {
    topic: 'Seeds', title: 'Garden diary', weeks: 10,
    entries: [
      'Peas are up, the radishes are faster as always.',
      'First warm evening, watered late and stayed longer.',
      'Cut the hedge back, but only where nobody nests.',
      'Too much rain; the slugs are having a party.',
      'First tomato of the year, eaten on the spot.',
      'Spread compost and planted the garlic.',
    ],
  },
  topics: [
    {
      name: 'Soil', signal: 'facts', tags: ['compost'],
      points: ['Never walk on the beds', 'Cover it in winter', 'Worms do the digging'],
      insight: 'Feed the soil, and the soil feeds the plants.',
      notes: [
        ['Compost in three boxes', 'One fills, one rests, one is used; turned twice a year.'],
        ['Stop digging, start covering', 'Since the beds are covered with leaves, they stay loose by themselves.'],
        ['Clay that learned to drain', 'Three years of compost did what the spade never could.'],
        ['What the weeds tell us', 'Nettles mean plenty of food, so the squash goes there.'],
        ['Coffee grounds, but few', 'A handful per square metre, or the seedlings sulk.'],
        ['Leaf mould takes two years', 'A wire ring and patience make the best soil for seeds.'],
      ],
    },
    {
      name: 'Tomatoes', signal: 'advice', tags: ['vegetables'],
      points: ['Water the soil, not the leaves', 'Airy rather than warm', 'Pick them in the evening'],
      insight: 'Fewer plants with more room give more tomatoes.',
      notes: [
        ['Plant them deep', 'The stem makes roots up to the first leaves.'],
        ['A roof against the blight', 'Dry leaves stay healthy; four posts and a sheet are enough.'],
        ['Seeds from the best fruit', 'Three days in a glass of water, then dry on paper.'],
        ['Side shoots out on Sundays', 'Small ones come off by hand and leave no wound.'],
        ['The yellow one wins again', 'First ripe, last standing, and the sweetest in the test.'],
        ['Green ones in September', 'In a paper bag with an apple they turn red within a week.'],
      ],
    },
    {
      name: 'Water', signal: 'discoveries', tags: ['rain'],
      points: ['Rarely but deeply', 'In the morning', 'Mulch saves every second can'],
      insight: 'Roots follow the water, so let them look for it.',
      notes: [
        ['Rain barrels in a row', 'Three barrels linked by a hose last for two dry weeks.'],
        ['Water deep, twice a week', 'Daily sprinkling only makes lazy roots.'],
        ['Clay pots as a reserve', 'Buried next to the squash and filled on Fridays.'],
        ['Finger test before the can', 'Dry on top says nothing; feel below the first joint.'],
        ['Mulch saves half the water', 'Grass cuttings, thin and dry, around everything thirsty.'],
        ['A timer for the holidays', 'Ten minutes at six, tested a week before leaving.'],
      ],
    },
    {
      name: 'Visitors', signal: 'discoveries', tags: ['insects'],
      points: ['No poison at all', 'A wild corner helps', 'Wait a week before acting'],
      insight: 'Most problems are somebody else\'s dinner.',
      notes: [
        ['Ladybirds against the aphids', 'Wait ten days, and the roses are clean again.'],
        ['Slugs prefer the wilted leaf', 'A board with old lettuce collects them overnight.'],
        ['Flowers on the migration route', 'Painted ladies refuel on thistle and aster on their long way.'],
        ['Hedgehog under the woodpile', 'The pile stays where it is until April.'],
        ['Net over the cabbage', 'Fine mesh from the first day, and no holes this year.'],
        ['Leave some mud for swallows', 'A wet corner in April is all they ask for.'],
      ],
    },
    {
      name: 'Fruit trees', signal: 'advice', tags: ['orchard'],
      points: ['Cut on a dry day', 'Look twice, cut once', 'Light in the middle'],
      insight: 'A swallow should be able to fly through the crown.',
      notes: [
        ['Prune the apple in February', 'First the dead, then the crossing, then a break.'],
        ['The pear that never bore', 'It was waiting for a second pear tree to bloom with it.'],
        ['Cherries: net or share', 'The top third belongs to the starlings.'],
        ['Plant trees in November', 'Roots keep growing while the branches sleep.'],
        ['Thin the apples in June', 'Half as many, twice as large, and a crop next year too.'],
        ['White trunks in winter', 'Lime keeps the bark from cracking in the sun.'],
      ],
    },
    {
      name: 'Bees', signal: 'facts', tags: ['hive'],
      points: ['Look, listen, do little', 'Never stand in the flight path', 'Notes after each visit'],
      insight: 'A hive knows more than any single bee in it.',
      notes: [
        ['How bees choose a home', 'Scouts dance for a place until enough others agree.'],
        ['The waggle dance, decoded', 'The angle shows the direction, the length shows the distance.'],
        ['Count pollen, not bees', 'Full baskets at the entrance mean there is brood inside.'],
        ['Leave them enough honey', 'Fifteen kilos stay in the hive for the winter.'],
        ['A swarm on the apple tree', 'Calm and heavy like a fruit; an hour later it was in a box.'],
        ['What blooms when', 'Willow, cherry, lime, ivy: no month without something to eat.'],
      ],
    },
    {
      name: 'Seeds', signal: 'facts', tags: ['sowing'],
      points: ['Date and name on each bag', 'Dark, dry and cool', 'Sow less, but more often'],
      insight: 'A label written today saves a guess in May.',
      notes: [
        ['Sowing calendar on the door', 'One line per week, and a tick when it is done.'],
        ['Lettuce every two weeks', 'A short row each time instead of forty heads at once.'],
        ['Test old seeds on paper', 'Ten seeds on a wet towel: seven up means good enough.'],
        ['Beans after the ice saints', 'Earlier rows were never ahead of the later ones.'],
        ['Swap seeds in February', 'Ours for theirs at the kitchen table, labels included.'],
        ['Carrots need patience', 'Three weeks of nothing, kept moist, and then all at once.'],
      ],
    },
  ],
}

const DESIGN: RealmNotes = {
  name: 'Design',
  log: {
    topic: 'Motion', title: 'Design review', weeks: 6,
    entries: [
      'Return page cleared of four lines that nobody read.',
      'Two drafts for the shelf view; the calm one won.',
      'Agreed on one size for all buttons at the counter.',
      'Tried the evening colours on the old tablet.',
      'Threw away the second menu.',
      'Checked the whole path with one hand only.',
    ],
  },
  topics: [
    {
      name: 'Colour', signal: 'preferences', tags: ['palette'],
      points: ['Checked in sun and at night', 'Never colour alone', 'Three tones are enough'],
      insight: 'One warm colour on a quiet ground is louder than ten.',
      notes: [
        ['One accent colour only', 'Amber means you can press it, and nothing else is amber.'],
        ['Night blue instead of black', 'Softer on old screens, and the pictures keep their depth.'],
        ['Status without traffic lights', 'A word and a shape say it, the colour only helps.'],
        ['Contrast on the old tablet', 'If it reads at the window at noon, it reads everywhere.'],
        ['Warm greys for long texts', 'Bone on indigo is easier to read for an hour than white.'],
        ['Colours for eight shelves', 'Eight tones from two families, and each has its own name.'],
      ],
    },
    {
      name: 'Type', signal: 'facts', tags: ['text'],
      points: ['Body text at sixteen pixels', 'Sixty characters a line', 'Two weights, no more'],
      insight: 'Good type is noticed only when it is missing.',
      notes: [
        ['Two typefaces, two jobs', 'One with character for titles, one that is quiet for reading.'],
        ['Numbers that line up', 'Digits of equal width stop the stock list from dancing.'],
        ['Short lines read faster', 'The page stays narrow even when the screen is wide.'],
        ['Headlines that say something', 'Three drills are free today beats Overview every time.'],
        ['Text that grows with you', 'At twice the size, every page still works.'],
        ['No words in capitals', 'They look loud and take longer to read.'],
      ],
    },
    {
      name: 'Icons', signal: 'facts', tags: ['symbols'],
      points: ['Same line, same corner', 'Always with a word', 'Drawn on a grid of twenty-four'],
      insight: 'If an icon needs to be explained, use the word.',
      notes: [
        ['Icon migration, one shelf a day', 'Old and new icons lived side by side for two weeks.'],
        ['A word below every icon', 'Helpers found the right button twice as fast.'],
        ['Tools drawn from the side', 'A saw seen from the front is only a line.'],
        ['The heart that meant save', 'Half of the members thought they were donating.'],
        ['Hexagons for the shelves', 'They fit together and leave no gaps, like in a hive.'],
        ['Twelve icons are enough', 'The other thirty were decoration.'],
      ],
    },
    {
      name: 'Forms', signal: 'advice', tags: ['input'],
      points: ['Labels above, never inside', 'Say what is wrong, and where', 'Keep what was typed'],
      insight: 'Every field is a question, so ask politely.',
      notes: [
        ['One column, always', 'Two columns were filled in the wrong order by one in four.'],
        ['Labels stay visible', 'A hint that vanishes while typing helps nobody.'],
        ['Mistakes shown in place', 'Next to the field, in plain words, after leaving it.'],
        ['The right keyboard for dates', 'Numbers for numbers saves twelve taps on a phone.'],
        ['Buttons that say what they do', 'Borrow for a week is better than OK.'],
        ['Never lose a typed text', 'The draft is kept, also when the page is closed.'],
      ],
    },
    {
      name: 'Motion', signal: 'discoveries', tags: ['animation'],
      points: ['Starts soft, ends soft', 'Shows where things come from', 'Can be switched off'],
      insight: 'Movement should explain, not entertain.',
      notes: [
        ['A third of a second is plenty', 'Longer feels like waiting, shorter like a flicker.'],
        ['Panels come from their side', 'What slides in from the right leaves to the right.'],
        ['A calm banner for big changes', 'It appears once, stays still and can be closed for good.'],
        ['Less motion on request', 'The system setting is respected, and nothing gets lost.'],
        ['Move the camera, not the map', 'People keep their bearings when the world stands still.'],
        ['Loading that looks like content', 'Grey lines in the right places make the wait feel shorter.'],
      ],
    },
    {
      name: 'Accessibility', signal: 'advice', tags: ['everyone'],
      points: ['Tested with the keyboard only', 'Touch targets of 44 pixels', 'Read aloud once a month'],
      insight: 'What helps one person usually helps all of them.',
      notes: [
        ['Try it without a mouse', 'Ten minutes with the tab key found six dead ends.'],
        ['Big targets for cold hands', 'The counter stands next to the door, and winter is long.'],
        ['Alt texts that help', 'Say what the tool looks like, not that it is a photo.'],
        ['Read the page aloud', 'The screen reader announced every shelf twice.'],
        ['Plain words on every page', 'If my neighbour understands it, it is good enough.'],
        ['Focus you can see', 'A clear amber ring, on every button, in both themes.'],
      ],
    },
    {
      name: 'Shelf map', signal: 'discoveries', tags: ['map'],
      points: ['Drawn from the real room', 'Entrance at the bottom', 'Tested by new members'],
      insight: 'A map may lie about sizes, never about neighbours.',
      notes: [
        ['The room seen from the door', 'People turn the map until the door is at the bottom.'],
        ['Landmarks beat numbers', 'Next to the red bench is found faster than shelf C4.'],
        ['Show the way, not the plan', 'One line from here to the tool is all that is needed.'],
        ['Zoom in two steps only', 'Room and shelf; everything between was confusing.'],
        ['The printed map by the door', 'Updated twice a year, and used more than the app.'],
        ['Empty places on the map', 'A faint outline tells that the ladder will be back.'],
      ],
    },
  ],
}

const PIANO: RealmNotes = {
  name: 'Piano',
  log: {
    topic: 'Practice', title: 'Practice log', weeks: 4,
    entries: [
      'Five short evenings, left hand first.',
      'Slow week, but the waltz now has a middle.',
      'Recorded myself and heard where I rush.',
      'Played for two friends, and nobody noticed the gap.',
    ],
  },
  topics: [
    {
      name: 'Practice', signal: 'advice', tags: ['habit'],
      points: ['Same time each day', 'Stop while it is still fun', 'One goal per session'],
      insight: 'Sleep does half of the practising.',
      notes: [
        ['Practise in short blocks', 'Three times ten minutes with a rest beat one long hour.'],
        ['Start with the hard bar', 'Fresh hands first go where it hurts.'],
        ['Slow is a tempo too', 'At half speed the fingers learn the right thing.'],
        ['Hands apart, then together', 'The left one gets two evenings on its own.'],
        ['Record it once a week', 'The phone hears what I do not want to hear.'],
        ['The lid stays open', 'An open piano is played twice as often.'],
      ],
    },
    {
      name: 'Scales', signal: 'facts', tags: ['technique'],
      points: ['Quiet hands, loose wrist', 'Metronome from sixty up', 'Two keys per week'],
      insight: 'Evenness comes first, and speed comes by itself.',
      notes: [
        ['Thumb under, not over', 'It starts moving as soon as the second finger plays.'],
        ['Scales in the dark', 'Without looking, the hand learns where the black keys are.'],
        ['B major is the easy one', 'The long fingers rest on the black keys by themselves.'],
        ['Same fingers every time', 'Write the fingering down once and never argue again.'],
        ['Scales as a small song', 'Loud going up, soft coming down, and suddenly it is music.'],
        ['Four octaves in spring', 'Two are clean already, the third is waiting for the thumb.'],
      ],
    },
    {
      name: 'Sight-reading', signal: 'discoveries', tags: ['reading'],
      points: ['Look ahead by one bar', 'Keep going, whatever happens', 'Five minutes are enough'],
      insight: 'Read shapes, not single notes.',
      notes: [
        ['Never stop to correct', 'The beat goes on, the wrong note is already gone.'],
        ['Read one bar ahead', 'The eyes walk in front, and the hands follow.'],
        ['Easy pieces, many of them', 'A new page each day teaches more than a hard one.'],
        ['Landmarks on the staff', 'Know five notes for sure and count from there.'],
        ['Tap the rhythm first', 'On the lid, with both hands, before the first key.'],
        ['Children\'s songs count', 'Simple tunes in six keys are harder than they look.'],
      ],
    },
    {
      name: 'Pieces', signal: 'events', tags: ['repertoire'],
      points: ['Three at a time', 'One easy, one new, one old', 'Dates in the margin'],
      insight: 'A piece is finished when it can rest for a month.',
      notes: [
        ['The slow waltz, page two', 'The middle part needs more air between the phrases.'],
        ['A lullaby by heart', 'Played for the first time without the sheet on the stand.'],
        ['Ragtime for rainy days', 'The left hand jumps, the right one pretends it is easy.'],
        ['Old pieces come back fast', 'Ten minutes, and the minuet from last year was there.'],
        ['Duet with a friend', 'We agreed on the tempo after the third cup of tea.'],
        ['Pieces for the summer party', 'Four short ones, all in a good mood.'],
      ],
    },
    {
      name: 'Harmony', signal: 'facts', tags: ['theory'],
      points: ['Play it, then name it', 'In three keys at least', 'Listen to the bass'],
      insight: 'Tension is a promise that the next chord keeps.',
      notes: [
        ['Four chords, many songs', 'Half of the songbook hides behind the same four chords.'],
        ['The circle on the wall', 'Neighbours in the circle of fifths share nearly all notes.'],
        ['Minor is not always sad', 'The dance in D minor is the happiest piece I know.'],
        ['Voices that move little', 'Keep the common note, and the change sounds smooth.'],
        ['The chord that waits', 'The seventh wants to go home, and everyone can hear it.'],
        ['Write a bass line first', 'Two steps and a jump carry a whole melody.'],
      ],
    },
    {
      name: 'Memory', signal: 'discoveries', tags: ['learning'],
      points: ['Tested away from the piano', 'From the end to the start', 'Rest between the tries'],
      insight: 'To remember something, try to recall it before you look.',
      notes: [
        ['Learn the last page first', 'Then you always walk towards what you know.'],
        ['Play it in your head', 'On the train, without keys, and the gaps show themselves.'],
        ['Anchors every eight bars', 'Places to jump to when the thread breaks.'],
        ['Recall before you look', 'Trying for ten seconds makes the answer stay.'],
        ['Sleep, then play again', 'What failed at night was there in the morning.'],
        ['Say the harmony aloud', 'Names hold on longer than finger movements.'],
      ],
    },
    {
      name: 'Instrument', signal: 'facts', tags: ['care'],
      points: ['Away from the heater', 'Tuned twice a year', 'Dust with a dry brush'],
      insight: 'It is older than all of us and wants steady air.',
      notes: [
        ['Tuning after the heating', 'Two weeks after the first cold nights, and again in spring.'],
        ['A bowl of water in winter', 'Dry air pulls the strings out of tune.'],
        ['The key that sticks', 'The A above middle C needs a little sanding.'],
        ['Felt under the feet', 'The neighbours hear less, and the floor is happy.'],
        ['A lamp for the sheets', 'Warm light from the left throws no shadow on the notes.'],
        ['The stool was too high', 'Two turns down, and the wrists stopped hurting.'],
      ],
    },
  ],
}

const HOUSE: RealmNotes = {
  name: 'House',
  topics: [
    {
      name: 'Kitchen rebuild', signal: 'events', tags: ['kitchen'],
      points: ['Measure three times', 'Photos before closing a wall', 'One room stays usable'],
      insight: 'Keep the old one until the new one works.',
      notes: [
        ['Cook while the kitchen moves', 'The old stove stays connected until the new one has made its first soup.'],
        ['Order of work, room by room', 'Pipes, wires, walls, floor, and the cupboards last.'],
        ['Worktop: oak beats stone', 'Warm to the touch, and a scratch can be sanded away.'],
        ['Drawers instead of doors', 'Everything can be seen from above, even the last pot.'],
        ['Photos of the open walls', 'Where the pipes run, with a ruler in the picture.'],
        ['The window above the sink', 'Two weeks later than planned, and worth every day.'],
      ],
    },
    {
      name: 'Heating', signal: 'discoveries', tags: ['energy'],
      points: ['Measured for one winter', 'Steady beats hot', 'Bleed the radiators in October'],
      insight: 'The cheapest warmth is the one that stays inside.',
      notes: [
        ['Lower the flow temperature', 'Five degrees less, and nobody in the house noticed.'],
        ['Steady warmth at night', 'Turning it down a little saves more than turning it off.'],
        ['Radiators need room', 'The sofa moved by a hand\'s width, and the room got warm.'],
        ['Bleed them from the bottom up', 'Ground floor first, then the pressure is checked again.'],
        ['One winter of numbers', 'A reading each Sunday shows what really helped.'],
        ['The bathroom is too warm', 'Its valve was stuck open for years.'],
      ],
    },
    {
      name: 'Attic', signal: 'facts', tags: ['insulation'],
      points: ['Dry before tight', 'No gaps at the beams', 'Wear a mask and long sleeves'],
      insight: 'A small gap loses more than a thin layer.',
      notes: [
        ['Wood fibre under the roof', 'Keeps the heat out in summer, which was the real problem.'],
        ['Tape every single seam', 'The wind test found two metres that we had missed.'],
        ['A hatch that closes tight', 'A rubber seal and a second latch stopped the draught.'],
        ['Leave a door for the bats', 'A slit at the gable, agreed with the roofer.'],
        ['Light from the north side', 'Even all day, and the room stays cool.'],
        ['What lives in the attic', 'Six boxes, labelled, and the rest found new homes.'],
      ],
    },
    {
      name: 'Workshop', signal: 'preferences', tags: ['tools'],
      points: ['Every tool has an outline', 'Sharp is safe', 'Sweep before leaving'],
      insight: 'A tool you cannot find is a tool you do not own.',
      notes: [
        ['Outlines on the tool wall', 'One look in the evening shows what is missing.'],
        ['Sharpen before you need it', 'Ten strokes after each use instead of an hour in spring.'],
        ['Borrow the big machines', 'The planer is used twice a year, so it can live elsewhere.'],
        ['Screws sorted by length', 'Jam jars, sorted from left to right, and no more searching.'],
        ['Light from two sides', 'No shadow on the line, and straighter cuts.'],
        ['Glue dries slower in winter', 'Leave the clamps on overnight when it is below ten degrees.'],
      ],
    },
    {
      name: 'Floors', signal: 'advice', tags: ['wood'],
      points: ['Test in the corner first', 'Along the light', 'Open windows, no wind'],
      insight: 'Preparing takes three days, and oiling takes one.',
      notes: [
        ['Oil instead of varnish', 'A worn place can be repaired without sanding the room.'],
        ['Sand along the boards', 'Coarse, medium, fine, and never skip the one in between.'],
        ['The board that creaks', 'Two screws from below, and the night is quiet.'],
        ['Felt under every chair', 'Checked on the first of the month, five minutes in all.'],
        ['Old boards, new places', 'The planks from the hall are the kitchen shelf now.'],
        ['Gaps filled with cord', 'Tarred rope keeps the draught out and moves with the wood.'],
      ],
    },
    {
      name: 'Electrics', signal: 'facts', tags: ['safety'],
      points: ['Checked by a professional', 'Fuse off, then test', 'Labels inside the box'],
      insight: 'A good label is the cheapest safety device.',
      notes: [
        ['Labels in the fuse box', 'Written for somebody who has never been here before.'],
        ['More sockets than you think', 'Two per wall were not enough in any room.'],
        ['Smoke alarms: test day', 'First Saturday of the month, the cat is warned.'],
        ['One switch for the hall', 'Turns off everything that should sleep when we leave.'],
        ['Light where the work is', 'Under the cupboards, not in the middle of the ceiling.'],
        ['Empty pipes for later', 'A spare tube in each wall costs little and saves dust.'],
      ],
    },
    {
      name: 'Cellar', signal: 'discoveries', tags: ['storage'],
      points: ['Air it only when it is cold', 'Nothing touches the wall', 'A list on the door'],
      insight: 'Damp comes in with summer air, not through the wall.',
      notes: [
        ['Air the cellar in winter', 'Cold air is dry; in July the door stays shut.'],
        ['Apples away from potatoes', 'Next to each other, the potatoes start to sprout.'],
        ['Shelves with a gap behind', 'Two fingers of air, and the wall stays dry.'],
        ['A list on the cellar door', 'What goes in gets a line, what goes out gets a stroke.'],
        ['The pump, tested in March', 'A bucket of water once a year, before it is needed.'],
        ['Jam from four summers', 'The oldest goes to the front, and plum is always first.'],
      ],
    },
  ],
}

const LANGUAGES: RealmNotes = {
  name: 'Languages',
  topics: [
    {
      name: 'Vocabulary', signal: 'advice', tags: ['words'],
      points: ['Ten new ones, no more', 'Always in a sentence', 'Spoken aloud'],
      insight: 'A word belongs to you after the third conversation.',
      notes: [
        ['Ten words, ten days', 'Small daily portions stay, and the big Sunday list is gone by Monday.'],
        ['Words come in sentences', 'To catch a train is easier to keep than to catch.'],
        ['Labels all over the kitchen', 'The fridge has been teaching me for a month.'],
        ['Cards that come back later', 'One day, three days, a week: just before I forget.'],
        ['Draw it instead', 'A bad sketch of a hedgehog is never forgotten.'],
        ['Cut the easy cards', 'What I know for sure only takes time from the rest.'],
      ],
    },
    {
      name: 'Italian verbs', signal: 'facts', tags: ['italian', 'grammar'],
      points: ['The five most used first', 'Out loud, with a rhythm', 'One tense per month'],
      insight: 'The irregular ones are irregular because everyone uses them.',
      notes: [
        ['To be and to have, first', 'With these two, half of all sentences can begin.'],
        ['Two kinds of past', 'One for the scene and one for what suddenly happened.'],
        ['Verbs while walking', 'One form per step, up the hill and down again.'],
        ['I would like, politely', 'The one form that opens every bakery door.'],
        ['Endings tell who', 'The small word for I can stay at home.'],
        ['Going to, as in music', 'The near future is only one short word away.'],
      ],
    },
    {
      name: 'Pronunciation', signal: 'discoveries', tags: ['sound'],
      points: ['Listen ten times, speak once', 'Exaggerate at home', 'Record and compare'],
      insight: 'The melody of a sentence matters more than any single sound.',
      notes: [
        ['Double letters take time', 'Hold them for a moment, or the year turns into something rude.'],
        ['Speak along with the radio', 'Half a second behind, without understanding everything.'],
        ['The rolled r, week by week', 'It starts with a soft d, said very fast.'],
        ['Stress moves the meaning', 'The same letters, and suddenly it is another word.'],
        ['Hum the sentence first', 'The tune is right before the words are.'],
        ['Open vowels, open mouth', 'A cork between the teeth is silly, and it works.'],
      ],
    },
    {
      name: 'Proverbs', signal: 'discoveries', tags: ['sayings'],
      points: ['Collected by ear', 'With the literal meaning', 'Who said it, and when'],
      insight: 'Every language has the same advice in different clothes.',
      notes: [
        ['One swallow makes no summer', 'In some languages it is spring, and the bird is always the same.'],
        ['Slowly you go far', 'Who goes slowly goes safely, and who goes safely goes far.'],
        ['Drop by drop', 'The stone gives in, not to force, but to patience.'],
        ['Birds of a feather', 'Other languages say that the similar look for the similar.'],
        ['The early bird, elsewhere', 'Somewhere else the morning has gold in its mouth.'],
        ['Many hands, light work', 'Heard at the counter on the day of the big clean-up.'],
      ],
    },
    {
      name: 'Loanwords', signal: 'facts', tags: ['history'],
      points: ['Sound changes, meaning drifts', 'Food travels first', 'Checked in two dictionaries'],
      insight: 'Words travel with the things they name.',
      notes: [
        ['How words travel', 'A small map of word migration: along rivers, with traders and cooks.'],
        ['Coffee, in twelve languages', 'The word hardly changed on its way across the sea.'],
        ['False friends, a list', 'They look alike and lead straight into trouble.'],
        ['Music speaks Italian', 'Piano means soft, and it gave the instrument its name.'],
        ['Borrowed and never returned', 'Nobody has ever asked for a word back.'],
        ['Words from the sea', 'Sailors brought home more words than goods.'],
      ],
    },
    {
      name: 'Reading list', signal: 'preferences', tags: ['books'],
      points: ['Two pages each evening', 'Look up only what repeats', 'Children\'s books are fine'],
      insight: 'Understanding most of it is enough to enjoy it.',
      notes: [
        ['Read what you know already', 'A favourite story in a new language explains itself.'],
        ['Underline, but do not stop', 'The dictionary waits until the end of the chapter.'],
        ['Comics teach small talk', 'Short sentences, and the picture helps.'],
        ['Cookbooks as textbooks', 'Mistakes are found out at dinner.'],
        ['Two pages before sleep', 'Few enough for every day, and a book in ten weeks.'],
        ['Poems are short', 'Eight lines can be learned while the tea is getting cold.'],
      ],
    },
    {
      name: 'Conversation', signal: 'events', tags: ['speaking'],
      points: ['Every Thursday evening', 'Mistakes are welcome', 'One new phrase each time'],
      insight: 'People answer a smile before they notice the grammar.',
      notes: [
        ['Thursday table, first evening', 'Five people, four languages, and one very good soup.'],
        ['Phrases that buy time', 'Let me think sounds better than silence.'],
        ['Ask to be corrected', 'Once at the end, not in the middle of the sentence.'],
        ['Describe it when it is lost', 'The thing that opens bottles did the job.'],
        ['On the phone, without hands', 'The hardest quarter of an hour of the month.'],
        ['Order without English', 'Three tries, and a cake I had not expected.'],
      ],
    },
  ],
}

export const REALMS: RealmNotes[] = [BACKEND, PRODUCT, BIRDS, GARDEN, DESIGN, PIANO, HOUSE, LANGUAGES]

/** Topics of different realms with something in common: their notes are linked. */
export const KINSHIP: [string, string][] = [
  ['Backend/Database', 'House/Kitchen rebuild'], ['Backend/Database', 'Product/Feedback'],
  ['Backend/Search', 'Product/Borrowing'], ['Backend/Search', 'Languages/Vocabulary'], ['Backend/Search', 'Design/Shelf map'],
  ['Backend/Login', 'Product/Onboarding'], ['Backend/Login', 'Design/Forms'],
  ['Backend/Background jobs', 'Product/Reminders'], ['Backend/Background jobs', 'Piano/Practice'],
  ['Backend/Deploys', 'Product/Opening day'], ['Backend/Deploys', 'House/Kitchen rebuild'],
  ['Backend/Caching', 'Design/Type'], ['Backend/Errors', 'Design/Forms'], ['Backend/Errors', 'House/Electrics'],
  ['Product/Borrowing', 'House/Workshop'], ['Product/Borrowing', 'Design/Forms'], ['Product/Reminders', 'Design/Motion'],
  ['Product/Onboarding', 'Design/Accessibility'], ['Product/Feedback', 'Design/Accessibility'],
  ['Product/Membership', 'Languages/Conversation'], ['Product/Roadmap', 'Garden/Seeds'], ['Product/Opening day', 'Design/Shelf map'],
  ['Birds/Songs', 'Languages/Pronunciation'], ['Birds/Songs', 'Piano/Harmony'], ['Birds/Feeder', 'Garden/Fruit trees'],
  ['Birds/Nest boxes', 'House/Workshop'], ['Birds/Nest boxes', 'House/Attic'], ['Birds/Migration', 'Languages/Loanwords'],
  ['Birds/Swallows', 'Languages/Proverbs'], ['Birds/Sightings', 'Garden/Visitors'], ['Birds/Binoculars', 'Design/Type'],
  ['Garden/Bees', 'Design/Icons'], ['Garden/Water', 'House/Cellar'], ['Garden/Seeds', 'Languages/Vocabulary'],
  ['Garden/Tomatoes', 'House/Cellar'], ['Garden/Soil', 'House/Attic'],
  ['Design/Motion', 'Piano/Scales'], ['Design/Colour', 'House/Floors'],
  ['Piano/Memory', 'Languages/Vocabulary'], ['Piano/Sight-reading', 'Languages/Reading list'],
  ['Piano/Harmony', 'Languages/Loanwords'], ['Piano/Instrument', 'House/Heating'],
]

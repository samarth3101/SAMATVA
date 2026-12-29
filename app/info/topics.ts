type Topic = {
  group: 'Explore' | 'Business' | 'Workspace' | 'Account' | 'Samatva' | 'Legal'
  slug: string
  title: string
  intro: string
  detail: string
  steps?: string[]
  action?: [label: string, href: string]
  audience?: 'member' | 'visitor'
}

// The public pages and footer share titles and slugs. Only the action opens a workspace.
export const topics: Topic[] = [
  {
    group: 'Explore',
    slug: 'products',
    title: 'Products',
    intro: 'Find everyday essentials and compare what nearby shops have in stock.',
    detail:
      'Buying rice for the week? Check how much each bag holds and what it costs. Choose a quantity and review the total before you place an order.',
    action: ['Browse products', '/explore'],
  },
  {
    group: 'Explore',
    slug: 'services',
    title: 'Services',
    intro: 'Find someone nearby for a repair, a print job or another local service.',
    detail:
      'Describe the work, where you need it and when. A provider can reply with a quote so you can check the scope and price before agreeing.',
    action: ['Find services', '/login?next=%2Fexplore%3Ftab%3Dservices'],
  },
  {
    group: 'Explore',
    slug: 'local-businesses',
    title: 'Local businesses',
    intro: 'Get to know the shops and service providers in your neighbourhood.',
    detail:
      'Start with a business name or category. Open a listing to see what the business offers and decide where to send your enquiry.',
    action: ['Explore the directory', '/login?next=%2Fexplore%3Ftab%3Dbusinesses'],
  },
  {
    group: 'Explore',
    slug: 'marketplace',
    title: 'Marketplace',
    intro: 'Compare offers from different sellers in one place.',
    detail:
      'If you’re buying for a gathering, check which sellers can supply the quantity you need. Review the offers and your order history before buying again.',
    action: ['Visit the marketplace', '/market'],
  },
  {
    group: 'Business',
    slug: 'shop-dashboard',
    title: 'Shop dashboard',
    intro: 'Keep your shop’s listings, stock and incoming orders together.',
    detail:
      'When a delivery arrives, check it against your records and update the quantities on hand. Your shop workspace keeps these records separate from personal purchases.',
    action: ['Open shop dashboard', '/merchant'],
  },
  {
    group: 'Business',
    slug: 'supplier-hub',
    title: 'Supplier hub',
    intro: 'Respond to requests from businesses that need stock.',
    detail:
      'Review the requested quantities, confirm the pack size and send a quote. For example, a café asking for 60 bottles can compare your offer for five cases of twelve.',
    action: ['Open supplier hub', '/supplier'],
  },
  {
    group: 'Business',
    slug: 'procurement',
    title: 'Procurement',
    intro: 'Source supplies for your business and keep a record of what you agreed to buy.',
    detail:
      'Turn a stock shortage into a request for your supplier. Check quantities and prices in the reply, then compare the delivery with the order when it arrives.',
    action: ['Open procurement', '/procurement'],
  },
  {
    group: 'Business',
    slug: 'add-a-business',
    title: 'Add a business',
    intro: 'Set up a business workspace under your existing Samatva account.',
    detail:
      'Choose the work you do, from selling goods and offering services to sourcing stock or supplying other businesses. Verify your email before you start.',
    action: ['Set up a business', '/onboarding'],
  },
  {
    group: 'Workspace',
    slug: 'home',
    title: 'Home',
    intro: 'Start with what you need today. Ask Sam a question or open a task directly.',
    detail:
      'Try a shopping list in English, Hindi or Marathi. You can also go straight to local services, business tools or your recent activity.',
    action: ['Open Home', '/home'],
  },
  {
    group: 'Workspace',
    slug: 'scan-documents',
    title: 'Scan documents',
    intro: 'Turn a printed shopping list or invoice into text you can check, edit and copy.',
    detail:
      'Try one scan as a guest, without creating an account. Your photo is read on this device. It never goes to a shop or changes stock.',
    steps: [
      'Choose a clear JPEG, PNG or WebP image up to 12 MB, or try the sample invoice. Keep the whole page in view.',
      'Select English, Hindi or Marathi. Printed text works best. Check quantities, units and prices against the original.',
      'Start your scan within 15 minutes. After a successful scan you have two minutes to edit and copy the text. Sign in or create an account to scan again.',
    ],
    action: ['Open scanner', '/scan'],
  },
  {
    group: 'Workspace',
    slug: 'bookings',
    title: 'Bookings',
    intro: 'Check available times and manage reservations from one place.',
    detail:
      'Times are shown in India Standard Time. Check the price and cancellation deadline before confirming a slot. Guests can browse availability and regular accounts can reserve.',
    action: ['View bookings', '/bookings'],
  },
  {
    group: 'Workspace',
    slug: 'activity',
    title: 'Activity',
    intro: 'See which orders and requests need your attention.',
    detail:
      'Review a new quote, see what’s waiting on a supplier or look up a completed order. Switch the workspace filter to focus on personal or business activity.',
    action: ['Open Activity', '/activity'],
  },
  {
    group: 'Account',
    slug: 'sign-in',
    title: 'Sign in',
    audience: 'visitor',
    intro: 'Return to your orders, conversations and business workspaces.',
    detail:
      'Use the email address and password you registered with. To explore with sample data, choose “Continue as evaluator” on the sign-in screen when available.',
    action: ['Continue to sign in', '/login'],
  },
  {
    group: 'Account',
    slug: 'create-account',
    title: 'Create account',
    audience: 'visitor',
    intro: 'Use one Samatva account for personal errands and business purchases.',
    detail:
      'Register with your email and choose a password. Start as a buyer, then verify your email to add a shop or another business workspace.',
    action: ['Create an account', '/register'],
  },
  {
    group: 'Account',
    slug: 'reset-password',
    title: 'Reset password',
    audience: 'visitor',
    intro: 'Request a reset link if you’ve forgotten your Samatva password.',
    detail:
      'Enter the email address you used to register. Follow the link in your inbox to choose a new password. If you need help, keep the link and password private when contacting us.',
    action: ['Request a reset link', '/forgot-password'],
  },
  {
    group: 'Account',
    slug: 'profile',
    title: 'Profile & settings',
    audience: 'member',
    intro: 'Review the account you’re using and how Samatva appears to you.',
    detail:
      'Check your profile, preferred language and available workspaces. You can return here to switch between personal and business tasks.',
    action: ['Open profile', '/account'],
  },
  {
    group: 'Account',
    slug: 'workspaces',
    title: 'Workspaces',
    audience: 'member',
    intro: 'Keep your personal purchases separate from the businesses you work with.',
    detail:
      'A shop can buy supplies and sell to customers under the same business identity. Open your account to find an existing workspace or set up another one.',
    action: ['Manage workspaces', '/account#workspaces'],
  },
  {
    group: 'Samatva',
    slug: 'ecosystem',
    title: 'Ecosystem',
    intro:
      'A family, a neighbourhood shop and a wholesaler can all use Samatva for different parts of the same purchase.',
    detail:
      'A family orders groceries from a shop. The shop checks its stock and requests more rice from a supplier. Each participant sees the work they need to do in their own workspace.',
    action: ['See the ecosystem', '/#process'],
  },
  {
    group: 'Samatva',
    slug: 'plans',
    title: 'Plans',
    intro:
      'Personal & Starter includes local shopping, service bookings and business listings at no monthly cost. Business adds order reports, spending details and refund tracking for ₹299 per 30 days.',
    detail:
      'For several locations, ask about Enterprise. If your team needs specific approval rules, workflows or reports, contact us for a custom quote.',
    action: ['Compare plans', '/#plans'],
  },
  {
    group: 'Samatva',
    slug: 'about-us',
    title: 'About us',
    intro: 'Samatva brings the people who buy, sell and supply goods and services into one local network.',
    detail:
      'We started with the way people in India already do business. You can ask for what you need in your language, compare offers and return to the same account when it’s time to restock your shop.',
    action: ['About the platform', '/#platform'],
  },
  {
    group: 'Legal',
    slug: 'terms',
    title: 'Terms of use',
    intro:
      'Use this preview to explore Samatva with sample information. The sample marketplace uses fictional businesses and simulated orders, payments, subscriptions and deliveries. No money changes hands and no goods or services will be delivered.',
    detail:
      'Use only accounts and workspaces you have permission to access. Please leave real payment details and confidential documents out of the preview.',
  },
  {
    group: 'Legal',
    slug: 'privacy',
    title: 'Privacy notice',
    intro:
      'Samatva uses your sign-in details to identify your account. It stores activity such as orders and bookings so you can return to them.',
    detail:
      'If you choose to draft an enquiry with Sarvam AI, we share that message with Sarvam. Leave out personal and confidential information. People you transact with may see the information you share in requests and quotes. Contact us if you have questions about your information or want to request deletion.',
  },
  {
    group: 'Legal',
    slug: 'cookies',
    title: 'Cookies',
    intro:
      'Samatva uses cookies to keep you signed in and browser storage to remember work in progress, including booking requests.',
    detail:
      'A temporary cookie remembers whether you have used the guest scanner in this browser session. Clearing site data may sign you out and remove unfinished requests. It does not delete your account or saved activity.',
  },
]

export function footerDirectory(isSignedIn: boolean) {
  const audience = isSignedIn ? 'member' : 'visitor'
  return Array.from(new Set(topics.map((topic) => topic.group)), (title) => {
    const links = topics
      .filter((topic) => topic.group === title && (!topic.audience || topic.audience === audience))
      .map(({ title, slug }) => [title, '/info/' + slug])
    if (title === 'Samatva') links.push(['Get in touch', '/contact'], ['Back to top', '#top'])
    return { title, links }
  })
}

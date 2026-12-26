import { redirect } from 'next/navigation'

// Old bookmarks use the same authentication and workspace checks as any Home visit.
export default function SamplePage() {
  redirect('/home')
}

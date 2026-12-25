import Market from './market'
export const dynamic = 'force-dynamic'
export default function Page() {
  return <Market enabled={Boolean(process.env.SARVAM_API_KEY?.trim())} />
}

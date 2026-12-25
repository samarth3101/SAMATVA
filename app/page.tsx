import Market from './market'
import { isSarvamEnabled } from '../lib/config'
export const dynamic = 'force-dynamic'
export default function Page() {
  return <Market enabled={isSarvamEnabled()} />
}

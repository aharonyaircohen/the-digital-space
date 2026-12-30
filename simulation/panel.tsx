import type {ReactNode} from 'react'
import './simulation.css'
export function SimulationPanel({children}:{children:ReactNode}) {
 return <main id="learner-main" className="simulation-main" dir="ltr" lang="en"><section className="simulation-panel">
 <p className="simulation-label">Staging / local test</p><h1>Simulated payment</h1>{children}
 </section></main>
}

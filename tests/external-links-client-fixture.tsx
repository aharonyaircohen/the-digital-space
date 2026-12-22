import {hydrateRoot} from 'react-dom/client'
import {flushSync} from 'react-dom'
import {AdapterFixture} from './external-links-adapter-fixture'
const node = document.getElementById('hydrate-links')!
const root = hydrateRoot(node, <AdapterFixture href="https://outside.example.invalid/resource"/>, {onRecoverableError: error => {throw error}})
Object.assign(window, {changeLink: (href: string) => flushSync(() => root.render(<AdapterFixture href={href}/>))})

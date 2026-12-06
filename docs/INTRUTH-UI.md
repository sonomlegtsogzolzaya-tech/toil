# InTruth interface adaptation

The Chrome extension's popup and on-page overlay reuse the UI design and CSS
from [InTruth](https://github.com/rpanigrahi222/intruth-factcheck), by Risha
Panigrahi, revision `486dfc96e866f3b324753011c037b2778dd5b6d3`.

The copied files are `apps/extension/src/popup/intruth-popup.css` and
`packages/design-system/intruth-overlay.css`. The popup and panel markup use
the upstream structure; the adapter binds that UI to Toil's existing event,
capture, translation, evidence and export implementation. No upstream AI
provider or background runtime is included. The remote font import has been
removed so that a page does not contact a third-party font server.

The original [license](INTRUTH-LICENSE.txt) is included in the compiled
extension's third-party notices. The adaptation is for personal, educational,
or research use only; obtain written permission from the author before
commercial use.

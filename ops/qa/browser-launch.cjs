'use strict'

// Shared by the QA runner and offline capture regressions. Return fresh options
// so a caller cannot mutate the configuration of a later browser launch.
function chromiumLaunchOptions() {
  return {
    headless: true,
    args: [
      '--disable-dev-shm-usage',
      // Partial raster can round identical rounded borders differently after a
      // repaint. Full raster preserves visible pixels without masking the UI.
      '--disable-partial-raster',
    ],
  }
}

module.exports = { chromiumLaunchOptions }

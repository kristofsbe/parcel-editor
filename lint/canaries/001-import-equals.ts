// Known-bad canary for 001-geom-no-framework-imports. Never imported or built.
import fs = require('fs');

export const canary = fs;

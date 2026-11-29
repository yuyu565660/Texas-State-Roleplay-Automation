'use strict';

const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const ignoredDirectories = new Set(['.git', 'node_modules']);
const ignoredFiles = new Set([
    'database/lowLetterLogs.json',
    'database/vehicleLogs.json',
    'scripts/check-branding.js'
]);
const textExtensions = new Set(['.js', '.json', '.md', '.yml', '.yaml', '.html', '.css', '.txt', '.env']);
const legacyBranding = /\\btexas\\b|texas[\\s_-]*state[\\s_-]*roleplay|texasr/i;
const matches = [];

function walk(directory) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
        if (entry.isDirectory() && ignoredDirectories.has(entry.name)) continue;
        const fullPath = path.join(directory, entry.name);
        if (entry.isDirectory()) {
            walk(fullPath);
            continue;
        }
        if (!entry.isFile()) continue;

        const relative = path.relative(root, fullPath).split(path.sep).join('/');
        if (ignoredFiles.has(relative)) continue;
        if (legacyBranding.test(relative)) matches.push(relative + ': outdated branding in file path');

        const extension = path.extname(entry.name).toLowerCase();
        if (!textExtensions.has(extension) && !entry.name.startsWith('.env')) continue;

        const contents = fs.readFileSync(fullPath, 'utf8');
        contents.split(/\\r?\\n/).forEach((line, index) => {
            if (legacyBranding.test(line)) {
                matches.push(relative + ':' + (index + 1) + ': ' + line.trim().slice(0, 200));
            }
        });
    }
}

walk(root);

if (matches.length) {
    console.error('Outdated project branding found:');
    for (const match of matches) console.error('- ' + match);
    process.exitCode = 1;
} else {
    console.log('Branding check passed: active text files use the current project branding.');
}

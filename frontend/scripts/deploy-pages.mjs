// Publishes the built frontend to the gh-pages branch (GitHub Pages: "Deploy from a branch").
// Usage: npm run deploy:pages   (needs push access to the repo)
import { execSync } from 'node:child_process'
import { copyFileSync, writeFileSync } from 'node:fs'

const run = (cmd, cwd = '.') => execSync(cmd, { stdio: 'inherit', cwd })
const remote = execSync('git remote get-url origin').toString().trim()

run('npm run build:pages')
copyFileSync('dist/index.html', 'dist/404.html') // deep links like /festival-cortex/incidents still load the app
writeFileSync('dist/.nojekyll', '')
run('git init -q -b gh-pages', 'dist')
run('git add -A', 'dist')
run('git -c user.name="Festival Cortex deploy" -c user.email="deploy@users.noreply.github.com" commit -q -m "Deploy frontend"', 'dist')
run(`git push -f ${remote} gh-pages`, 'dist')
console.log('\nPublished to gh-pages. Live at https://erikonitu.github.io/festival-cortex/ once Pages is enabled for that branch.')

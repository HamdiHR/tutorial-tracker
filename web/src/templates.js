// Starting points for the import screen. Plain markdown: they go through the same importer and review editor as anything pasted.
export const TEMPLATES = [
  { id: 'sample', label: 'Sample: Git in an afternoon', text: `# Git in an afternoon

## Sprint 1: Your first repository

### Set up Git

#### Install Git

Download Git from https://git-scm.com and run the installer with the default options.

#### ✅ Verify it works

Open a terminal and run:

\`\`\`bash
git --version
\`\`\`

You should see a version number.

#### Tell Git who you are

\`\`\`bash
git config --global user.name "Your Name"
git config --global user.email "you@example.com"
\`\`\`

### Make your first commit

#### Create a repository

\`\`\`bash
mkdir hello-git && cd hello-git
git init
\`\`\`

#### Save a first change

Create a file called \`hello.txt\`, then:

\`\`\`bash
git add hello.txt
git commit -m "Add hello.txt"
\`\`\`

#### ✅ Verify the history

\`\`\`bash
git log --oneline
\`\`\`

You should see one commit.

## Sprint 2: Working with branches

### Branches

#### Create a branch

\`\`\`bash
git switch -c my-feature
\`\`\`

#### Make a change and commit it

Edit \`hello.txt\`, then add and commit it as before.

#### ✅ Verify the branches

\`\`\`bash
git log --oneline --all --graph
\`\`\`

### Merging

#### Merge your branch

\`\`\`bash
git switch main
git merge my-feature
\`\`\`

#### ✅ Verify the result

\`hello.txt\` on \`main\` now has your change.
` },
  { id: 'blank', label: 'Blank outline to fill in', text: `# My tutorial

## Sprint 1: The first big part

### First lesson

#### First step

What to do, in a sentence or two. Code goes in a fenced block.

#### ✅ Verify it worked

How to know the step is done. A step titled "Verify …" (with or without the ✅) is a check.

### Second lesson

#### Another step

More text here.

## Sprint 2: The next big part

### Another lesson

#### A step

Text.
` },
];

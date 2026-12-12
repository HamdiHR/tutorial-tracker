// A small, complete example: four sprint files (one per file) and a messy notes document with no headings.
// Used by the demo (no key, no tokens) and downloadable as a zip so you can try dropping a real folder.
const sprint = (n, title, goal, tickets) => `# Sprint ${n} - ${title}\n\n${goal}\n\n` + tickets.map(([name, steps]) => `## ${n}.${tickets.findIndex((t) => t[0] === name) + 1} ${name}\n\n` + steps.map(([s, body]) => `### ${s}\n\n${body}\n`).join('\n')).join('\n');

export const EXAMPLE_FILES = [
  ['00-setup.md', sprint(0, 'Setup', 'Get your tools ready before the first lesson.', [
    ['Install the tools', [['Install a code editor', 'Download and install a code editor such as VS Code.'], ['Install Git', 'Install Git, then run `git --version` in a terminal.'], ['Verify the tools', 'Check that `git --version` prints a version number.']]],
    ['Make your first folder', [['Create a project folder', 'Create a folder called `web-basics` and open it in your editor.'], ['Start a repository', 'Run `git init` inside the folder.']]]])],
  ['01-html.md', sprint(1, 'HTML basics', 'Learn how a page is built from tags.', [
    ['Browser and HTTP', [['Read how a page loads', 'A browser asks a server for a file and shows it. Open the developer tools and look at the Network tab.'], ['Verify the request', 'Reload a page and find its first request in the Network tab.']]],
    ['Tags and structure', [['Write a first page', 'Create `index.html` with a heading and two paragraphs.'], ['Add a list and a link', 'Add a list of three items and a link to another page.'], ['Verify in the browser', 'Open the file in your browser and check that everything shows.']]]])],
  ['02-css.md', sprint(2, 'Styling', 'Make the page look the way you want.', [
    ['Selectors and colours', [['Link a stylesheet', 'Create `style.css` and link it from `index.html`.'], ['Colour the headings', 'Give the headings a colour and the page a background.']]],
    ['The box model', [['Read about margin and padding', 'Every element is a box with content, padding, border and margin.'], ['Space your page', 'Add padding to the paragraphs and a margin between sections.'], ['Verify the spacing', 'Use the inspector to see the box of a paragraph.']]]])],
  ['03-javascript.md', sprint(3, 'JavaScript', 'Make the page react to the visitor.', [
    ['First script', [['Add a script', 'Create `app.js` and link it at the end of `index.html`.'], ['Show a message', 'Use `console.log("hello")` and open the console to see it.']]],
    ['Events', [['React to a click', 'Add a button and change the heading text when it is clicked.'], ['Verify the click', 'Click the button and check that the heading changes.']]]])],
].map(([name, text]) => ({ name, text }));

export const MESSY_NOTES = `Notes on learning Rust

Week 1 - the basics

Install Rust
Run the installer from the official site and open a new terminal.
Check that cargo --version prints a version number.

Variables and types
Variables are immutable by default. Use let mut to change them.
Try a small program that adds two numbers and prints the result.

Week 2 - ownership

What is ownership
Every value has one owner. When the owner goes out of scope the value is dropped.
Read the chapter on ownership once, slowly.

Borrowing
You can lend a value with a reference. A reference never outlives its owner.
Write a function that takes a reference and prints a string.
Verify that the compiler rejects a second mutable borrow.

Week 3 - a small project

Plan the project
Pick a tiny command line tool, for example a word counter.
Write down three things it must do.

Build it
Create the project with cargo new and write the first version.
Test it on a real text file and check the counts by hand.
`;

export const exampleFiles = () => EXAMPLE_FILES.map((f) => ({ file: new File([f.text], f.name, { type: 'text/markdown' }), path: 'web-basics/' + f.name }));

// Version 2 of the example, for trying "update a tutorial": one ticket renamed, one step reworded, one step added, one ticket removed, one new sprint file.
const sprint4 = sprint(4, 'Projects', 'Put it all together.', [['Build a small page', [['Plan the page', 'Sketch the page on paper first.'], ['Build it', 'Use what you learned in sprints 1 to 3.'], ['Verify it', 'Show it to a friend and ask what is unclear.']]]]);
export const EXAMPLE_FILES_V2 = [
  EXAMPLE_FILES[0],
  { name: '01-html.md', text: EXAMPLE_FILES[1].text.replace('## 1.1 Browser and HTTP', '## 1.1 How the web works').replace('A browser asks a server for a file and shows it.', 'A browser asks a server for a file and shows it. The server answers with a status code such as 200.') },
  { name: '02-css.md', text: EXAMPLE_FILES[2].text.replace('### Verify the spacing', '### Add a media query\n\nMake the page change at a narrow width.\n\n### Verify the spacing') },
  { name: '03-javascript.md', text: EXAMPLE_FILES[3].text.slice(0, EXAMPLE_FILES[3].text.indexOf('## 3.2 Events')) },
  { name: '04-projects.md', text: sprint4 },
];
export const exampleFilesV2 = () => EXAMPLE_FILES_V2.map((f) => ({ file: new File([f.text], f.name, { type: 'text/markdown' }), path: 'web-basics/' + f.name }));

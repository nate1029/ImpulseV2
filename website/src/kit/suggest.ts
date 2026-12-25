// "Write it for me": a few sentences put together from what someone picked.
// Never the same twice in a row on one device, and only things a person can
// truly say before using Impulse: what they hope for and what they would like.

const pick = <T>(list: readonly T[]) => list[Math.floor(Math.random() * list.length)]

const OPENING = ['I found Impulse today and I like the idea.', 'This looks useful to me.', 'I like that I can just say what I want.', 'The idea is simple, and I like that.', 'This is the kind of tool I was looking for.', 'I am excited to try this.', 'I like how clear the website is.', 'Good idea: describe it, then see it run.', 'I had not seen anything like this for Arduino.', 'It looks easy to start with.', 'I like seeing the circuit and not only the code.', 'Nice work so far.']
const WHO: Record<string, readonly string[]> = {
  Student: ['I am a student, so clear explanations matter most to me.', 'As a student I often get stuck on wiring.', 'I am studying, and I would use this for my projects.', 'I am a student and I do not have many parts at home.', 'For my course I need things that work the first time.'],
  Teacher: ['I teach, and my class would need something this simple.', 'As a teacher I look for tools that students can use alone.', 'I teach beginners, so fewer steps is better.', 'I would like to show this in my class.', 'In my lessons most time goes into finding small mistakes.'],
  Maker: ['I make things for fun and want to spend less time on wiring.', 'I have a drawer full of parts and too many ideas.', 'I build small things at the weekend.', 'As a maker I like to try many versions quickly.', 'I enjoy building, less so the searching for errors.'],
  Engineer: ['I work as an engineer and like to test an idea quickly.', 'As an engineer I care about pins and timing being right.', 'I would use it for quick prototypes.', 'I want to see exactly what the code does to each pin.', 'For me it has to be fast and honest about errors.'],
  'Just curious': ['I am only looking around, but it made me want to build something.', 'I am new to electronics.', 'I have never used an Arduino before.', 'I am curious how far I can get without knowing much.', 'I came to look, and now I want to try it.'],
}
const WANT: Record<string, readonly string[]> = {
  'Learn Arduino': ['I want to understand why the code works, not only get it.', 'I hope it explains each step in simple words.', 'Learning the basics by doing is what I need.', 'Short lessons for beginners would help me.'],
  'Build a project': ['I already have a project in mind.', 'I want to get one real project finished.', 'I hope it can help from the idea to the working board.', 'I would love a list of project ideas to start from.'],
  'Test without parts': ['Trying it in the simulator before buying parts is great for me.', 'The simulator is the best part for me.', 'I want to be sure it works before I order anything.', 'More parts in the simulator would be great.'],
  'Fix my code': ['I hope it can find mistakes in code I already have.', 'I spend too long on error messages.', 'Help with errors is what I need most.', 'I would like it to say in simple words what went wrong.'],
  'Teach a class': ['Ready-made lessons would save me a lot of time.', 'I would like to share one project with the whole class.', 'It has to work on the computers in our school.', 'Seeing how each student is doing would help.'],
}
const WISH = ['Please add more examples.', 'A phone version would be nice.', 'Please keep a free plan.', 'More languages would help many people.', 'I would like to share my project with a friend.', 'Short videos would help me start.', 'Please support as many boards as you can.', 'It would be great if it also worked without internet.', 'A way to save and compare versions would be useful.', 'Please keep it as simple as it is now.', 'I would like to see what other people build.', 'A list of the parts to buy would help.']
const END = ['Thank you!', 'Good luck with it!', 'I look forward to trying it.', 'I will tell you how it goes.', 'Keep going!', '', '', '']

const recent: string[] = []
/** A new text each time. `topics` are the answers someone picked, in any number. */
export function suggest(topics: string[]): string {
  let text = ''
  for (let tries = 0; tries < 40; tries++) {
    const who = topics.map(t => WHO[t]).filter(Boolean), want = topics.map(t => WANT[t]).filter(Boolean)
    const parts = [pick(OPENING), who.length ? pick(pick(who)) : '', want.length ? pick(pick(want)) : '', pick(WISH), pick(END)].filter(Boolean)
    text = parts.join(' ')
    if (!recent.includes(text)) break
  }
  recent.push(text)
  if (recent.length > 200) recent.shift()
  return text
}

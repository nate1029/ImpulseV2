import { stepLabel } from '../steps.js';

test('model calls think; tools say what they do', () => {
  expect(stepLabel({ type: 'thinking' })).toBe('Thinking');
  expect(stepLabel(null)).toBe('Thinking');
  expect(stepLabel({ type: 'tool', name: 'get_editor_code' })).toBe('Reading the sketch');
  expect(stepLabel({ type: 'tool', name: 'libraries' })).toBe('Checking the libraries');
  expect(stepLabel({ type: 'tool', name: 'compile_sketch' })).toBe('Compiling the code');
  expect(stepLabel({ type: 'tool', name: 'something_new' })).toBe('Working');
});

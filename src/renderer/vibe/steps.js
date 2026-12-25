// What the agent is doing, in words: the one status line under the question.

const TOOL_STEPS = {
  show_parts: 'Placing the parts',
  get_editor_code: 'Reading the sketch',
  list_files: 'Reading the sketch',
  get_circuit: 'Looking at the circuit',
  libraries: 'Checking the libraries',
  read_docs: 'Reading the documentation',
  get_component_guide: 'Looking up the parts',
  get_board_info: 'Checking the board',
  get_mcu_guide: 'Checking the board',
  search_boards: 'Checking the board',
  serial: 'Reading what the board prints',
  get_current_state: 'Reading the sketch',
  get_current_sketch_path: 'Reading the sketch',
  search_code: 'Searching',
  search_memory: 'Searching past fixes',
  list_boards: 'Checking boards',
  list_ports: 'Checking ports',
  analyze_error: 'Analyzing',
  record_fix: 'Noting the fix',
  read_serial: 'Reading Serial',
  connect_serial: 'Opening Serial',
  send_serial: 'Writing to Serial',
  disconnect_serial: 'Closing Serial',
  auto_detect_baud: 'Finding the baud rate',
  set_baud_rate: 'Setting the baud rate',
  get_baud_rate: 'Reading the baud rate',
  get_available_baud_rates: 'Reading the baud rate',
  edit_code: 'Writing the code',
  set_editor_code: 'Writing the code',
  use_finished_project: 'Starting from a project that worked',
  replace_in_code: 'Writing the code',
  save_sketch: 'Saving',
  compile_sketch: 'Compiling the code',
  upload_sketch: 'Uploading to the board',
};

/** { type: 'thinking' } | { type: 'tool', name } → the words for it. */
export function stepLabel(step) {
  if (!step || step.type === 'thinking') return 'Thinking';
  return TOOL_STEPS[step.name] || 'Working';
}

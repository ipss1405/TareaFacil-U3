import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { Preferences } from '@capacitor/preferences';
import { vi } from 'vitest';
import { TaskService } from './task.service';
import { TasksPage } from './tasks/tasks.page';
import { ExternalTask } from './external-task.model';
import { createTaskTestContext } from './testing/task-test-context';

vi.mock('@capacitor/preferences', () => ({ Preferences: { get: vi.fn(), set: vi.fn() } }));

describe('EVA3 controlled local security controls', () => {
  let context: ReturnType<typeof createTaskTestContext>;
  let tasks: TaskService;
  beforeEach(async () => {
    context = createTaskTestContext();
    await TestBed.configureTestingModule({ imports: [TasksPage], providers: [provideRouter([]), ...context.providers] }).compileComponents();
    tasks = TestBed.inject(TaskService); await tasks.ready; TestBed.tick();
  });

  it('blocks cross-user reads, edits, completion and deletion and exposes nothing after logout', async () => {
    const a = await tasks.persistLocalChange(() => tasks.addTask('Privada A', 'Detalle A'))!;
    context.currentUser.set(context.userB);
    const b = await tasks.persistLocalChange(() => tasks.addTask('Privada B', 'Detalle B'))!;
    expect(tasks.getTask(a!.id)).toBeUndefined();
    expect(tasks.updateTask(a!.id, 'Cambio no autorizado', 'Detalle')).toBe(false);
    tasks.toggleTask(a!.id); tasks.deleteTask(a!.id);
    expect(tasks.tasks().map(task => task.id)).toEqual([b!.id]);
    context.currentUser.set(context.userA);
    expect(tasks.getTask(a!.id)).toEqual(a);
    expect(tasks.getTask(b!.id)).toBeUndefined();
    context.currentUser.set(null);
    expect(tasks.tasks()).toEqual([]);
    expect(tasks.addTask('Sin sesión', 'Detalle')).toBeUndefined();
    expect(tasks.updateTask(a!.id, 'Cambio', 'Detalle')).toBe(false);
  });

  it.each([
    [' ', 'Descripción válida'],
    ['Título válido', ' '],
    ['', '']
  ])('rejects missing trimmed fields: %j / %j', (title, description) => {
    const before = tasks.tasks();
    expect(tasks.addTask(title, description)).toBeUndefined();
    expect(tasks.updateTask(before[0].id, title, description)).toBe(false);
    expect(tasks.tasks()).toBe(before);
  });

  it('rejects invalid scheduling and manipulated external task types without changing records', async () => {
    const before = tasks.tasks();
    expect(tasks.addTask('Título', 'Descripción', undefined, 'not-a-date')).toBeUndefined();
    const forged = { id: 1, userId: 999, title: 'Externa', completed: 'false' } as unknown as ExternalTask;
    await expect(tasks.importTasks([forged], context.userA.id)).rejects.toThrow();
    expect(tasks.tasks()).toBe(before);
  });

  it('assigns imported data to the authenticated user rather than the external userId', async () => {
    await tasks.importTasks([{ id: 901, userId: 999999, title: 'Origen externo', completed: false }], context.userA.id);
    const task = tasks.tasks().find(value => value.externalId === 901)!;
    expect(task.userId).toBe(context.userA.id);
    context.currentUser.set(context.userB);
    expect(tasks.getTask(task.id)).toBeUndefined();
  });

  it('renders a script-like task title as literal text without creating executable elements', async () => {
    const title = '<img src=x onerror="window.__eva3Executed=true">';
    await tasks.persistLocalChange(() => tasks.addTask(title, '<script>untrusted</script>'));
    const fixture = TestBed.createComponent(TasksPage);
    fixture.detectChanges();
    const titles = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('.task-info h3'));
    const heading = titles.find(node => node.textContent === title)!;
    expect(heading).toBeDefined();
    expect(heading.querySelector('img, script')).toBeNull();
    expect((fixture.nativeElement as HTMLElement).querySelector('.task-info script')).toBeNull();
  });
});

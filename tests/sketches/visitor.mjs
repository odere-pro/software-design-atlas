const none = () => ({})

export default [
  {
    has: 'interface NodeVisitor<R>',
    proves: 'three passes run over one tree, and a second run of a pass gives the same answer',
    get: ['Num', 'Add', 'evaluate', 'print', 'count'],
    stubs: none,
    run({ Num, Add, evaluate, print, count }, { assert }) {
      const tree = new Add(new Num(1), new Add(new Num(2), new Num(3)))
      for (let i = 0; i < 2; i++) {
        assert.equal(tree.accept(evaluate), 6)
        assert.equal(tree.accept(print), '(1 + (2 + 3))')
        assert.equal(tree.accept(count), 5)
      }
      assert.equal(new Num(0).accept(count), 1)
    },
  },
  {
    has: 'class AreaVisitor',
    proves: 'each shape reaches its own area method through accept',
    get: ['AreaVisitor', 'Circle', 'Square', 'total'],
    stubs: none,
    run({ AreaVisitor, Circle, Square, total }, { assert }) {
      assert.equal(total, Math.PI * 4 + 9)
      const area = new AreaVisitor()
      assert.equal(new Square(3).accept(area), 9)
      assert.equal(new Circle(0).accept(area), 0)
    },
  },
]

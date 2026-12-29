export default [
  {
    has: 'const city = order.getCustomer().getAddress().getCity();',
    notRun: 'fragments of three files: two methods stand outside a class and `const city` is declared twice; checked by hand inside classes',
  },
]

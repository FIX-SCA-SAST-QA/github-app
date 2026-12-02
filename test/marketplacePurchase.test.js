const { Probot, ProbotOctokit, Context } = require("probot");
const { marketplacePurchase } = require('../src/handlers/marketplacePurchase');
const privateKey = "privateKey";

describe("marketplacePurchase events", () => {
  let context = {};

  describe("marketplacePurchase events", () => {
    beforeEach(async () => {
   jest.clearAllMocks();
    })

    test('handle marketplacePurchase events', async () => {
      await marketplacePurchase(context);
    });
});
});
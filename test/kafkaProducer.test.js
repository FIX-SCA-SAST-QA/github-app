// Set up required Kafka environment variables before any imports
process.env.KAFKA_CLIENT_ID = 'test-client-id';
process.env.KAFKA_BROKERS = 'localhost:9092';
process.env.KAFKA_TOPIC = 'test-topic';

                                                                                                                                                                                                                                                                                                                                                                                                                 const { mockProducer, mockConnect, mockSend, mockDisconnect } = require("kafkajs");
const { sendMessagesInChunksToKafka, publishMessagesToKafka, kafkaTopic } = require("../src/services/kafkaProducer");

jest.mock('kafkajs', () => {
    const mockConnect = jest.fn();
    const mockSend = jest.fn();
    const mockDisconnect = jest.fn();
    const mockProducer = jest.fn().mockReturnValue({
        connect: mockConnect,
        send: mockSend,
        disconnect: mockDisconnect
    })

    return {
        Kafka: jest.fn().mockImplementation(() => {
            return {
                producer: mockProducer
            };
        }),
        Partitioners: {
            DefaultPartitioner: jest.fn().mockReturnValue(0)
        },
        mockProducer,
        mockConnect,
        mockSend,
        mockDisconnect
    };
});

describe("kafkaProducer", () => {

    afterEach(() => {
        jest.clearAllMocks();
    });

    describe("publishMessagesToKafka", () => {
        const messages = [
            { key: "key1", value: "value1" },
            { key: "key2", value: "value2" },
        ];

        it("should publish messages to Kafka", async () => {

            await publishMessagesToKafka(messages);

            expect(mockProducer).toHaveBeenCalledTimes(1);
            expect(mockConnect).toHaveBeenCalledWith();
            expect(mockSend).toHaveBeenCalledWith({ topic: kafkaTopic, messages });
            expect(mockSend).toHaveBeenCalledTimes(1);
            expect(mockDisconnect).toHaveBeenCalledWith();
        });
    });

    describe('sendMessagesInChunksToKafka', () => {

        it('should publish messages in chunk to Kafka', async () => {
            const messages = [
                { key: 'key1', value: 'message1' },
                { key: 'key2', value: 'message2' },
            ];
            const chunkSize = 1;
            await sendMessagesInChunksToKafka(messages, chunkSize);
            expect(mockSend).toHaveBeenCalledTimes(2);
            expect(mockSend).toHaveBeenNthCalledWith(1, {
                topic: kafkaTopic,
                messages: [
                    { key: 'key1', value: 'message1' },
                ],
            });
            expect(mockSend).toHaveBeenNthCalledWith(2, {
                topic: kafkaTopic,
                messages: [
                    { key: 'key2', value: 'message2' },
                ],
            });
        });
        it('should publish messages in chunks to Kafka of specified size', async () => {
            const messages = [
                { key: 'key1', value: 'message1' },
                { key: 'key2', value: 'message2' },
                { key: 'key3', value: 'message3' },
                { key: 'key4', value: 'message4' },
                { key: 'key5', value: 'message5' },
            ];
            const chunkSize = 2;
            await sendMessagesInChunksToKafka(messages, chunkSize);
            expect(mockSend).toHaveBeenCalledTimes(3);
            expect(mockSend).toHaveBeenNthCalledWith(1, {
                topic: kafkaTopic,
                messages: [
                    { key: 'key1', value: 'message1' },
                    { key: 'key2', value: 'message2' },
                ],
            });
            expect(mockSend).toHaveBeenNthCalledWith(2, {
                topic: kafkaTopic,
                messages: [
                    { key: 'key3', value: 'message3' },
                    { key: 'key4', value: 'message4' },
                ],
            });
            expect(mockSend).toHaveBeenNthCalledWith(3, {
                topic: kafkaTopic,
                messages: [
                    { key: 'key5', value: 'message5' },
                ],
            });
        });
        it('should handle chunk size larger than number of messages to publish', async () => {
            const messages = [
                { key: 'key1', value: 'message1' },
                { key: 'key2', value: 'message2' },
                { key: 'key3', value: 'message3' },
            ];
            const chunkSize = 500;
            sendMessagesInChunksToKafka(messages, chunkSize);
            expect(mockSend).toHaveBeenCalledTimes(1);
            expect(mockSend).toHaveBeenNthCalledWith(1, {
                topic: kafkaTopic,
                messages: [
                    { key: 'key1', value: 'message1' },
                    { key: 'key2', value: 'message2' },
                    { key: 'key3', value: 'message3' },
                ],
            });
        });
        it('should handle no messages to publish', async () => {
            const messages = [];
            const chunkSize = 500;
            sendMessagesInChunksToKafka(messages, chunkSize);
            expect(mockSend).toHaveBeenCalledTimes(0);
        });
    });
});

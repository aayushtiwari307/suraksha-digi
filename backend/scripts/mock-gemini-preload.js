const g = require('../src/config/gemini');
g.callGemini = async () => 'mock';
g.generateFraudExplanation = async () => 'mock explanation';
g.generateSafetyMessage = async () => 'mock safety message';
g.parseTransactionSmsWithGemini = async () => null;

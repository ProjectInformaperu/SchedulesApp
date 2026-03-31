"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
var __param = (this && this.__param) || function (paramIndex, decorator) {
    return function (target, key) { decorator(target, key, paramIndex); }
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.ReportsService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const visit_report_entity_1 = require("./entities/visit-report.entity");
const client_credit_info_entity_1 = require("../clients/entities/client-credit-info.entity");
const events_gateway_1 = require("../events/events.gateway");
const client_entity_1 = require("../clients/entities/client.entity");
let ReportsService = class ReportsService {
    reportRepository;
    creditRepository;
    clientRepository;
    eventsGateway;
    constructor(reportRepository, creditRepository, clientRepository, eventsGateway) {
        this.reportRepository = reportRepository;
        this.creditRepository = creditRepository;
        this.clientRepository = clientRepository;
        this.eventsGateway = eventsGateway;
    }
    parseDate(val) {
        if (!val || val === "" || val === "null" || val === "undefined")
            return null;
        if (typeof val !== 'string')
            return val;
        if (/^\d{8}$/.test(val)) {
            const day = val.substring(0, 2);
            const month = val.substring(2, 4);
            const year = val.substring(4, 8);
            return `${year}-${month}-${day}`;
        }
        if (val.length < 4)
            return null;
        return val;
    }
    async createSyncReport(payload) {
        const reportData = {
            client: { id: payload.client_id },
            worker: { id: payload.worker_id },
            data: payload.data,
            event_timestamp: payload.event_timestamp ? new Date(payload.event_timestamp) : new Date(),
            sync_status: 'sincronizado',
        };
        if (payload.travel_time_seconds != null)
            reportData.travel_time_seconds = payload.travel_time_seconds;
        if (payload.visit_time_seconds != null)
            reportData.visit_time_seconds = payload.visit_time_seconds;
        if (payload.photos && payload.photos.length > 0)
            reportData.photos = payload.photos;
        if (payload.location_at_report) {
            reportData.location_at_report = {
                type: 'Point',
                coordinates: [payload.location_at_report.lng, payload.location_at_report.lat],
            };
        }
        const report = this.reportRepository.create(reportData);
        const savedReport = await this.reportRepository.save(report);
        const clientExists = await this.clientRepository.findOne({ where: { id: payload.client_id } });
        if (clientExists) {
            await this.clientRepository.update(payload.client_id, {
                status: payload.new_status || 'visitado',
                current_worker: null,
            });
        }
        else {
            console.warn(`[ReportsService] Client ID ${payload.client_id} not found. Skipping client update.`);
        }
        if (payload.credit_info && Object.keys(payload.credit_info).length > 0) {
            const creditInfo = await this.creditRepository.findOne({ where: { client_id: payload.client_id } });
            const newCreditInfo = creditInfo || this.creditRepository.create({ client_id: payload.client_id });
            const scrubbedInfo = { ...payload.credit_info };
            Object.keys(scrubbedInfo).forEach(key => {
                const lowerKey = key.toLowerCase();
                if (lowerKey.includes('fecha') || lowerKey.includes('fec_') || lowerKey.includes('date')) {
                    scrubbedInfo[key] = this.parseDate(scrubbedInfo[key]);
                }
            });
            const hasChanges = Object.keys(scrubbedInfo).some(key => newCreditInfo[key] !== scrubbedInfo[key]);
            if (hasChanges) {
                Object.assign(newCreditInfo, scrubbedInfo);
                await this.creditRepository.save(newCreditInfo);
            }
        }
        this.eventsGateway.emitReportUpdate(savedReport);
        return savedReport;
    }
};
exports.ReportsService = ReportsService;
exports.ReportsService = ReportsService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(visit_report_entity_1.VisitReport)),
    __param(1, (0, typeorm_1.InjectRepository)(client_credit_info_entity_1.ClientCreditInfo)),
    __param(2, (0, typeorm_1.InjectRepository)(client_entity_1.Client)),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        typeorm_2.Repository,
        typeorm_2.Repository,
        events_gateway_1.EventsGateway])
], ReportsService);
//# sourceMappingURL=reports.service.js.map